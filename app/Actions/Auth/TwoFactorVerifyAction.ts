import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { Auth, authCookie, consumeTwoFactorChallenge, verifyTwoFactorLoginCode } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { opsKvDelete, opsKvGet, opsKvSet } from '../../Support/sqlite-kv'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' }
const TWO_FACTOR_COOKIE = 'of_2fa_challenge'
const MAX_CHALLENGE_ATTEMPTS = 5
const NS_2FA_ATTEMPTS = 'auth:2fa_attempts'

function challengeKey(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 32)
}

async function peekTwoFactorChallenge(challengeToken: string): Promise<number | null> {
  try {
    const row = await (db as any).primary
      .selectFrom('two_factor_challenges')
      .where('id', '=', challengeToken)
      .select(['user_id', 'expires_at'])
      .executeTakeFirst()
    if (!row?.user_id)
      return null
    const expMs = Date.parse(String(row.expires_at ?? '').replace(' ', 'T'))
    if (Number.isFinite(expMs) && Date.now() >= expMs)
      return null
    return Number(row.user_id)
  }
  catch {
    return null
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
  const secure = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production' ? '; Secure' : ''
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
    const code = String(request.get('code') ?? '').replace(/\s+/g, '')

    if (!challengeToken || !/^\d{6,8}$/.test(code)) {
      if (wantsHtml(request))
        return seeOther('/login?e=2fa', request)
      return Response.json({ ok: false, message: 'Provide a valid 6-digit verification code and challenge token.' }, { status: 422, headers: PRIVATE_HEADERS })
    }

    // Peek challenge WITHOUT burning it first so a mistyped digit doesn't invalidate the user's challenge.
    const pendingUserId = await peekTwoFactorChallenge(challengeToken)
    if (!pendingUserId) {
      const expiredHeaders = new Headers(PRIVATE_HEADERS)
      if (cookieChallenge)
        expiredHeaders.append('Set-Cookie', clearTwoFactorCookie())
      if (wantsHtml(request)) {
        expiredHeaders.set('Location', localizedLocation('/login?e=failed', request))
        return new Response(null, { status: 303, headers: expiredHeaders })
      }
      expiredHeaders.set('Content-Type', 'application/json')
      return new Response(JSON.stringify({ ok: false, message: '2FA challenge expired or invalid.' }), { status: 401, headers: expiredHeaders })
    }

    const attemptKey = challengeKey(challengeToken)
    const validCode = await verifyTwoFactorLoginCode(pendingUserId, code).catch(() => false)
    if (!validCode) {
      const prior = Number(opsKvGet<number>(NS_2FA_ATTEMPTS, attemptKey) ?? 0) + 1
      if (prior >= MAX_CHALLENGE_ATTEMPTS) {
        await consumeTwoFactorChallenge(challengeToken).catch(() => null)
        opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
        const lockedHeaders = new Headers(PRIVATE_HEADERS)
        if (cookieChallenge)
          lockedHeaders.append('Set-Cookie', clearTwoFactorCookie())
        if (wantsHtml(request)) {
          lockedHeaders.set('Location', localizedLocation('/login?e=failed', request))
          return new Response(null, { status: 303, headers: lockedHeaders })
        }
        lockedHeaders.set('Content-Type', 'application/json')
        return new Response(JSON.stringify({ ok: false, message: 'Too many invalid 2FA attempts; please sign in again.' }), { status: 429, headers: lockedHeaders })
      }
      opsKvSet(NS_2FA_ATTEMPTS, attemptKey, prior, 600)
      if (wantsHtml(request))
        return seeOther('/login?e=2fa', request)
      return Response.json({ ok: false, message: 'Invalid 2FA verification code.' }, { status: 401, headers: PRIVATE_HEADERS })
    }

    // Atomically consume the challenge only after the TOTP code verified.
    const userId = await consumeTwoFactorChallenge(challengeToken).catch(() => null)
    opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
    if (!userId || Number(userId) !== pendingUserId) {
      if (wantsHtml(request))
        return seeOther('/login?e=failed', request)
      return Response.json({ ok: false, message: '2FA challenge expired or already used.' }, { status: 401, headers: PRIVATE_HEADERS })
    }

    const loginResult = await Auth.loginUsingId(Number(userId))
    if (!loginResult?.token) {
      if (wantsHtml(request))
        return seeOther('/login?e=failed', request)
      return Response.json({ ok: false, message: 'Unable to issue session token.' }, { status: 500, headers: PRIVATE_HEADERS })
    }

    const csrfHeader = createCsrfCookie(request as unknown as Request)
    const headers = new Headers({
      ...PRIVATE_HEADERS,
      'Vary': 'Cookie',
      ...(wantsHtml(request)
        ? { Location: localizedLocation('/dashboard', request) }
        : { 'Content-Type': 'application/json' }),
    })
    const sameOrigin = isSameOriginRequest(request as unknown as { headers?: Headers, url?: string })
    if (wantsHtml(request) || sameOrigin) {
      headers.append('Set-Cookie', authCookie(String(loginResult.token)))
      headers.append('Set-Cookie', csrfHeader)
      headers.append('Set-Cookie', clearTwoFactorCookie())
    }

    if (wantsHtml(request))
      return new Response(null, { status: 303, headers })

    return new Response(JSON.stringify({ ok: true, token: loginResult.token }), { status: 200, headers })
  },
})
