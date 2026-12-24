import type { AppleProvider } from '@stacksjs/socials'
import { randomBytes } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import {
  createTwoFactorChallenge,
  getTwoFactorState,
  passkeySignInRequired,
  shouldSecureAuthCookie,
} from '@stacksjs/auth'
import User from '@stacksjs/defaults/app/Models/User.ts'
import { dispatch } from '@stacksjs/events'
import { log } from '@stacksjs/logging'
import { isUniqueViolation } from '@stacksjs/orm'
import { db, sqlDateTime } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { makeHash } from '@stacksjs/security'
import { rememberAccountLocale } from '../../Support/account-preferences'
import { seeOther, signInPage, withLocalePrefix } from '../../Support/formResponse'
import { issueSession, sessionCookies, sessionStart } from '../../Support/issue-session'
import {
  clearLocaleCookie,
  clearNonceCookie,
  clearPkceCookie,
  clearStateCookie,
  nextCookie,
  nextFromRequest,
  nonceFromRequest,
  pkceFromRequest,
  providerFor,
  localeFromRequest,
  stateFromRequest,
  supportedProvider,
} from '../../Support/social'

function sanitizeDisplayName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
  return cleaned || fallback
}

function parseAppleUserName(raw: unknown): string {
  if (!raw)
    return ''
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    const nameObj = (parsed as { name?: { firstName?: unknown, lastName?: unknown } })?.name
    if (!nameObj || typeof nameObj !== 'object')
      return ''
    return [nameObj.firstName, nameObj.lastName]
      .map(part => String(part ?? '').trim())
      .filter(Boolean)
      .join(' ')
  }
  catch {
    return ''
  }
}

function readCallbackParam(request: RequestInstance, key: string): string {
  if (String(request.method || 'GET').toUpperCase() === 'POST') {
    const body = (request as { formBody?: Record<string, unknown>, jsonBody?: Record<string, unknown> }).formBody
      ?? (request as { jsonBody?: Record<string, unknown> }).jsonBody
    if (body && typeof body === 'object' && key in body)
      return String(body[key] ?? '')
    return ''
  }
  return String(request.get(key) ?? '')
}

/**
 * Finish a Google or Apple sign-in.
 *
 * Security invariants enforced:
 * 1. `state` cookie matches callback parameter.
 * 2. Google requires PKCE verifier; Apple requires OIDC `nonce` verification
 *    and reads parameters strictly from POST `formBody`.
 * 3. Provider must vouch that the email is verified (`emailVerified === true`).
 * 4. Refuses auto-linking onto an existing unverified local password account
 *    (prevents OAuth pre-account takeover where an attacker pre-registers a
 *    victim's email with a known password).
 * 5. Rotates the `X-CSRF-Token` cookie on session issuance.
 */
export default new Action({
  name: 'SocialCallbackAction',
  description: 'Finish a Google or Apple sign-in',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('social-callback', 30).per('minute')

    const name = supportedProvider(String(request.getParam('provider') ?? ''))
    if (!name)
      return seeOther('/login?e=failed', request)


    // The sign-in started on a page in this language; the callback lands in it too.
    const reqWithHeaders = request as unknown as { headers: Headers }
    const locale = localeFromRequest(reqWithHeaders, name)
    const localized = (location: string) => withLocalePrefix(location, locale === 'en' ? '' : `/${locale}`)

    const next = nextFromRequest(reqWithHeaders, name)

    const method = String(request.method || 'GET').toUpperCase()
    if ((name === 'apple' && method !== 'POST') || (name === 'google' && method !== 'GET'))
      return seeOther(localized('/login?e=failed'))

    const provider = providerFor(name)
    if (!provider)
      return seeOther(localized('/login?e=unavailable'))

    const expected = stateFromRequest(reqWithHeaders, name)
    const verifier = name === 'google' ? pkceFromRequest(reqWithHeaders, name) : null
    const expectedNonce = name === 'apple' ? nonceFromRequest(reqWithHeaders, name) : null
    const actual = readCallbackParam(request, 'state')
    const code = readCallbackParam(request, 'code')
    const appleUserField = name === 'apple' ? readCallbackParam(request, 'user') : ''

    const failed = (reason: string): Response => {
      const headers = new Headers({
        'Location': localized(signInPage(next, reason)),
        'Cache-Control': 'private, no-store',
      })
      headers.append('Set-Cookie', clearStateCookie(name))
      if (name === 'google')
        headers.append('Set-Cookie', clearPkceCookie(name))
      if (name === 'apple')
        headers.append('Set-Cookie', clearNonceCookie(name))
      headers.append('Set-Cookie', clearLocaleCookie(name))
      headers.append('Set-Cookie', nextCookie(name, ''))
      return new Response(null, { status: 303, headers })
    }

    if (!code || !provider.validateState(expected, actual))
      return failed('failed')

    if (name === 'google') {
      if (!verifier)
        return failed('failed')
      provider.withCodeVerifier(verifier)
    }

    if (name === 'apple' && !expectedNonce)
      return failed('failed')

    let socialUser
    try {
      const token = await provider.getAccessToken(code)
      socialUser = name === 'apple'
        ? await (provider as AppleProvider).getUserByToken(token, { nonce: expectedNonce! })
        : await provider.getUserByToken(token)
    }
    catch (error) {
      log.warn(`[SocialCallbackAction] ${name} token exchange failed: ${error instanceof Error ? error.message : String(error)}`)
      return failed('failed')
    }

    const email = String(socialUser?.email ?? '').trim().toLowerCase()
    if (!email || email.length > 254)
      return failed('noemail')

    if (socialUser.emailVerified !== true)
      return failed('unverified')

    const existing = await User.where('email', email).first()

    // Pre-account takeover defense: never silently link or auto-verify an
    // existing unverified local password account (an attacker could have
    // pre-registered this email with an attacker-known password).
    if (existing && !(existing as { email_verified_at?: unknown }).email_verified_at) {
      log.warn(`[SocialCallbackAction] refused ${name} link onto unverified local account`)
      return failed('unverified_local')
    }

    let createdNew = false
    const fallbackName = email.split('@')[0] || 'Farmer'
    const displayName = sanitizeDisplayName(
      socialUser.name || parseAppleUserName(appleUserField),
      fallbackName,
    )

    if (!existing) {
      try {
        // The User model neither declares nor accepts `email_verified_at`, so
        // a model create refused it and every first sign-in failed. Written
        // as the framework writes a provider-verified account: the address
        // the provider vouched for, stamped verified, with a random password
        // nobody knows (the farmer can set one through a reset).
        const now = sqlDateTime()
        await db.insertInto('users').values({
          email,
          name: displayName,
          password: await makeHash(randomBytes(32).toString('hex')),
          email_verified_at: now,
          created_at: now,
          updated_at: now,
        }).execute()
        createdNew = true
      }
      catch (error) {
        if (!isUniqueViolation(error)) {
          log.error(`[SocialCallbackAction] user create failed: ${error instanceof Error ? error.message : String(error)}`)
          return failed('failed')
        }
      }
    }

    const account = existing ?? await User.where('email', email).first()
    if (!account?.id)
      return failed('failed')

    // Re-check verification on concurrent race loser
    if (!(account as { email_verified_at?: unknown }).email_verified_at)
      return failed('unverified_local')

    if (createdNew) {
      void Promise.resolve(dispatch('user:registered', {
        id: Number(account.id),
        email,
        to: email,
        name: displayName,
        locale,
      })).catch((err) => {
        log.warn(`[SocialCallbackAction] welcome event dispatch failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }

    const accountId = Number(account.id)
    // Always enforce passkey-only policy BEFORE issuing a 2FA challenge.
    if (await passkeySignInRequired(accountId))
      return failed('passkey')

    await rememberAccountLocale(accountId, locale)
    const { enabled: twoFactorEnabled } = await getTwoFactorState(accountId)
    if (twoFactorEnabled) {
      const challengeToken = await createTwoFactorChallenge(accountId)
      const secure = shouldSecureAuthCookie() ? '; Secure' : ''
      const headers = new Headers({
        'Location': localized(signInPage(next, '2fa')),
        'Cache-Control': 'private, no-store',
        'Vary': 'Cookie',
      })
      headers.append('Set-Cookie', `of_2fa_challenge=${encodeURIComponent(String(challengeToken))}; Path=/; Max-Age=300; HttpOnly; SameSite=Lax${secure}`)
      headers.append('Set-Cookie', clearStateCookie(name))
      if (name === 'google')
        headers.append('Set-Cookie', clearPkceCookie(name))
      if (name === 'apple')
        headers.append('Set-Cookie', clearNonceCookie(name))
      headers.append('Set-Cookie', clearLocaleCookie(name))
      headers.append('Set-Cookie', nextCookie(name, ''))
      return new Response(null, { status: 303, headers })
    }

    const session = await issueSession(accountId, request)
    if (!session)
      return failed('failed')

    const headers = new Headers({
      'Location': localized(sessionStart(session, next)),
      'Cache-Control': 'private, no-store',
      'Vary': 'Cookie',
    })
    for (const cookie of sessionCookies(session, request))
      headers.append('Set-Cookie', cookie)
    headers.append('Set-Cookie', clearStateCookie(name))
    if (name === 'google')
      headers.append('Set-Cookie', clearPkceCookie(name))
    if (name === 'apple')
      headers.append('Set-Cookie', clearNonceCookie(name))
    headers.append('Set-Cookie', clearLocaleCookie(name))
    headers.append('Set-Cookie', nextCookie(name, ''))

    return new Response(null, { status: 303, headers })
  },
})
