import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import {
  Auth,
  consumeTwoFactorChallenge,
  passkeySignInRefusal,
  passkeySignInRequired,
  remainingTwoFactorRecoveryCodes,
  shouldSecureAuthCookie,
} from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { parseSqlDateTime } from '@stacksjs/database/runtime'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { isSafeRelativeRedirectPath, localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import type { IssuedSession } from '../../Support/issue-session'
import { issueSession, sessionBody, sessionCookies, sessionStart } from '../../Support/issue-session'
import { checkSecondFactor, isRecoveryCode, isSecondFactorCode, readSecondFactorCode } from '../../Support/reauthenticate'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { opsKvDelete, opsKvSetIfAbsent, opsKvUpdate } from '../../Support/sqlite-kv'
import { checkStands, holdAfterRecovery, noteCredentialCheck, releaseCheck } from '../../Support/step-up'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' }
const TWO_FACTOR_COOKIE = 'of_2fa_challenge'
const MAX_CHALLENGE_ATTEMPTS = 5
const NS_2FA_ATTEMPTS = 'auth:2fa_attempts'
const NS_2FA_INFLIGHT = 'auth:2fa_inflight'

/** Where to go after sign-in: the page that asked for it, never another site or the API. */
function nextPath(request: RequestInstance): string {
  const raw = String(request.get('next') ?? '').trim()
  return raw && isSafeRelativeRedirectPath(raw) && !raw.startsWith('/api/') ? raw : '/dashboard'
}

/** Back to the code prompt, keeping where sign-in was headed. */
function loginPath(reason: string, request: RequestInstance): string {
  const next = nextPath(request)
  return `/login?e=${reason}${next === '/dashboard' ? '' : `&next=${encodeURIComponent(next)}`}`
}

function promptAgain(reason: string, request: RequestInstance): Response {
  return seeOther(loginPath(reason, request), request)
}

function challengeKey(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 32)
}

async function peekTwoFactorChallenge(challengeToken: string): Promise<number | null> {
  try {
    const row = await db.primary
      .selectFrom('two_factor_challenges')
      .where('id', '=', challengeToken)
      .select(['user_id', 'expires_at'])
      .executeTakeFirst()
    if (!row?.user_id)
      return null
    const expDate = parseSqlDateTime(String(row.expires_at ?? ''))
    if (!expDate || Date.now() >= expDate.getTime())
      return null
    return Number(row.user_id)
  }
  catch {
    return null
  }
}

/** Use up the challenge. A session that was issued for one already used, or that could not be used up, is ended again. */
async function consumeChallenge(challengeToken: string, session: IssuedSession | null): Promise<number | null> {
  let userId: number | null = null
  try {
    userId = Number(await consumeTwoFactorChallenge(challengeToken)) || null
    return userId
  }
  finally {
    if (userId === null && session)
      await Auth.revokeToken(session.token)
  }
}

function readTwoFactorCookie(request: { headers?: Headers } | null | undefined): string {
  const raw = request?.headers?.get?.('cookie') ?? ''
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1)
      continue
    if (part.slice(0, idx).trim() !== TWO_FACTOR_COOKIE)
      continue
    try {
      return decodeURIComponent(part.slice(idx + 1).trim())
    }
    catch {
      return ''
    }
  }
  return ''
}

function clearTwoFactorCookie(): string {
  const secure = shouldSecureAuthCookie() ? '; Secure' : ''
  return `${TWO_FACTOR_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`
}

/**
 * `POST /api/auth/two-factor`
 *
 * Completes a browser or native TOTP 2FA login challenge initiated by
 * `SignInAction` or `SocialCallbackAction`, reading the challenge token from
 * the HttpOnly cookie (browser) or request body (native JSON client).
 */
export default new Action({
  name: 'TwoFactorVerifyAction',
  description: 'Complete TOTP 2FA verification challenge and issue session cookie',
  method: 'POST',

  async handle(request: RequestInstance) {
    const cookieChallenge = readTwoFactorCookie(request as unknown as { headers?: Headers })
    // Always enforce same-origin whenever the browser cookie challenge is present (even on Accept: application/json)
    if ((wantsHtml(request) || Boolean(cookieChallenge)) && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('two-factor-verify', 15).per('minute')

    const challengeToken = (cookieChallenge || String(request.get('challenge_token') ?? '')).trim()
    const code = readSecondFactorCode(request)

    const refuseCode = () => wantsHtml(request)
      ? promptAgain(challengeToken ? '2fa_invalid' : '2fa', request)
      : Response.json({ ok: false, message: 'Provide a valid 6-digit verification code and challenge token.' }, { status: 422, headers: PRIVATE_HEADERS })
    if (!challengeToken || (code && !isSecondFactorCode(code)))
      return refuseCode()

    // Peek challenge WITHOUT burning it first so a mistyped digit doesn't invalidate the user's challenge.
    const pendingUserId = await peekTwoFactorChallenge(challengeToken)
    if (!pendingUserId) {
      const expiredHeaders = new Headers(PRIVATE_HEADERS)
      if (cookieChallenge)
        expiredHeaders.append('Set-Cookie', clearTwoFactorCookie())
      if (wantsHtml(request)) {
        expiredHeaders.set('Location', localizedLocation(loginPath('2fa_expired', request), request))
        return new Response(null, { status: 303, headers: expiredHeaders })
      }
      expiredHeaders.set('Content-Type', 'application/json')
      return new Response(JSON.stringify({ ok: false, message: '2FA challenge expired or invalid.' }), { status: 401, headers: expiredHeaders })
    }

    // Without a code, only a retry of a sign-in that failed after its code was accepted.
    const step = { action: 'sign_in', token: challengeToken } as const
    if (!code && !checkStands(step, pendingUserId))
      return refuseCode()

    const attemptKey = challengeKey(challengeToken)
    // Cross-process SQLite in-flight lock so concurrent workers cannot race verification on the same challenge.
    if (!opsKvSetIfAbsent(NS_2FA_INFLIGHT, attemptKey, 1, 15)) {
      return Response.json({ ok: false, message: 'Verification already in progress; try again.' }, { status: 429, headers: PRIVATE_HEADERS })
    }

    let session: IssuedSession | null
    try {
      // Atomically reserve an attempt in SQLite BEFORE verifying so concurrent requests cannot race past MAX_CHALLENGE_ATTEMPTS.
      const prior = opsKvUpdate<number, number>(
        NS_2FA_ATTEMPTS,
        attemptKey,
        (cur) => {
          const next = Number(cur ?? 0) + 1
          return { value: next, ttlSeconds: 600, result: next }
        },
      )
      if (prior > MAX_CHALLENGE_ATTEMPTS) {
        await consumeTwoFactorChallenge(challengeToken).catch(() => null)
        opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
        const lockedHeaders = new Headers(PRIVATE_HEADERS)
        if (cookieChallenge)
          lockedHeaders.append('Set-Cookie', clearTwoFactorCookie())
        if (wantsHtml(request)) {
          lockedHeaders.set('Location', localizedLocation(loginPath('failed', request), request))
          return new Response(null, { status: 303, headers: lockedHeaders })
        }
        lockedHeaders.set('Content-Type', 'application/json')
        return new Response(JSON.stringify({ ok: false, message: 'Too many invalid 2FA attempts; please sign in again.' }), { status: 429, headers: lockedHeaders })
      }

      const checked = await checkSecondFactor(pendingUserId, code, step)
      if (!checked.ok && checked.reason === 'locked') {
        if (wantsHtml(request))
          return promptAgain('locked', request)
        return Response.json({ ok: false, message: 'Too many invalid 2FA attempts; try again later.' }, { status: 429, headers: { ...PRIVATE_HEADERS, 'Retry-After': String(checked.retryAfter) } })
      }

      if (!checked.ok) {
        if (prior >= MAX_CHALLENGE_ATTEMPTS) {
          await consumeTwoFactorChallenge(challengeToken).catch(() => null)
          opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
          const lockedHeaders = new Headers(PRIVATE_HEADERS)
          if (cookieChallenge)
            lockedHeaders.append('Set-Cookie', clearTwoFactorCookie())
          if (wantsHtml(request)) {
            lockedHeaders.set('Location', localizedLocation(loginPath('failed', request), request))
            return new Response(null, { status: 303, headers: lockedHeaders })
          }
          lockedHeaders.set('Content-Type', 'application/json')
          return new Response(JSON.stringify({ ok: false, message: 'Too many invalid 2FA attempts; please sign in again.' }), { status: 429, headers: lockedHeaders })
        }
        if (wantsHtml(request))
          return promptAgain('2fa_invalid', request)
        return Response.json({ ok: false, message: 'Invalid 2FA verification code.' }, { status: 401, headers: PRIVATE_HEADERS })
      }

      // Enforce passkey-only sign-in policy even on 2FA completion.
      if (await passkeySignInRequired(pendingUserId)) {
        await consumeTwoFactorChallenge(challengeToken).catch(() => null)
        opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
        if (wantsHtml(request))
          return promptAgain('passkey', request)
        return Response.json(passkeySignInRefusal(), { status: 403, headers: PRIVATE_HEADERS })
      }

      // The session first and the challenge after it: if either cannot be written,
      // the challenge is still there to try again with, and the code is not asked for twice.
      let consumed: number | null
      try {
        session = await issueSession(pendingUserId, request)
        consumed = await consumeChallenge(challengeToken, session)
      }
      catch (error) {
        log.error(`[two-factor] sign-in of user ${pendingUserId} failed after its code was accepted: ${error instanceof Error ? error.message : String(error)}`)
        return wantsHtml(request)
          ? promptAgain('2fa_retry', request)
          : Response.json({ ok: false, code: 'try_again', message: 'You could not be signed in just now. Send this again within five minutes; the code is not needed again.' }, { status: 503, headers: PRIVATE_HEADERS })
      }
      releaseCheck(step)
      if (consumed !== pendingUserId) {
        if (wantsHtml(request))
          return promptAgain('2fa_expired', request)
        return Response.json({ ok: false, message: '2FA challenge expired or already used.' }, { status: 401, headers: PRIVATE_HEADERS })
      }
    }
    finally {
      try {
        opsKvDelete(NS_2FA_INFLIGHT, attemptKey)
      }
      catch (error) {
        log.warn(`[auth] a two-factor attempt lock could not be released and will expire by itself: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (!session) {
      if (wantsHtml(request))
        return promptAgain('2fa_expired', request)
      return Response.json({ ok: false, message: 'Unable to issue session token.' }, { status: 500, headers: PRIVATE_HEADERS })
    }

    try {
      opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
      noteCredentialCheck(session.token, pendingUserId)
      if (isRecoveryCode(code))
        holdAfterRecovery(session.token, pendingUserId)
    }
    catch (error) {
      // Signed in all the same: the protected actions will just ask again.
      log.warn(`[two-factor] could not note the check of user ${pendingUserId}: ${error instanceof Error ? error.message : String(error)}`)
    }
    // Nothing would get them in next time, so they are taken to where they can change that.
    const lastCode = isRecoveryCode(code) && await remainingTwoFactorRecoveryCodes(pendingUserId).then(left => left === 0, () => false)
    const headers = new Headers({ ...PRIVATE_HEADERS, Vary: 'Cookie' })
    for (const cookie of sessionCookies(session, request))
      headers.append('Set-Cookie', cookie)
    if (cookieChallenge)
      headers.append('Set-Cookie', clearTwoFactorCookie())

    if (wantsHtml(request)) {
      headers.set('Location', localizedLocation(lastCode ? '/two-factor/setup?e=last_code' : sessionStart(session, nextPath(request)), request))
      return new Response(null, { status: 303, headers })
    }

    return Response.json({ ok: true, ...sessionBody(session) }, { headers })
  },
})
