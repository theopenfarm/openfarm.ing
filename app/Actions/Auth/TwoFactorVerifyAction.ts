import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import {
  Auth,
  authCookie,
  consumeTwoFactorChallenge,
  passkeySignInRefusal,
  passkeySignInRequired,
  shouldSecureAuthCookie,
  verifyTwoFactorLoginCode,
  verifyTwoFactorRecoveryCode,
} from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { parseSqlDateTime } from '@stacksjs/database/runtime'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { isSafeRelativeRedirectPath, localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { opsKvDelete, opsKvSetIfAbsent, opsKvUpdate } from '../../Support/sqlite-kv'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' }
const TWO_FACTOR_COOKIE = 'of_2fa_challenge'
const MAX_CHALLENGE_ATTEMPTS = 5
const NS_2FA_ATTEMPTS = 'auth:2fa_attempts'
const NS_2FA_INFLIGHT = 'auth:2fa_inflight'

/** An authenticator code, or one of the recovery codes shown when two-factor sign-in was turned on. */
const AUTHENTICATOR_CODE = /^\d{6,8}$/
const RECOVERY_CODE = /^[0-9a-f]{8}(?:-?[0-9a-f]{8}){3}$/i

/** Where to go after sign-in: the page that asked for it, never another site or the API. */
function nextPath(request: RequestInstance): string {
  const raw = String(request.get('next') ?? '').trim()
  return raw && isSafeRelativeRedirectPath(raw) && !raw.startsWith('/api/') ? raw : '/dashboard'
}

/** Back to the code prompt, keeping where sign-in was headed. */
function promptAgain(reason: string, request: RequestInstance): Response {
  const next = nextPath(request)
  return seeOther(`/login?e=${reason}${next === '/dashboard' ? '' : `&next=${encodeURIComponent(next)}`}`, request)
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
    const code = String(request.get('code') ?? '').replace(/\s+/g, '')

    if (!challengeToken || !(AUTHENTICATOR_CODE.test(code) || RECOVERY_CODE.test(code))) {
      if (wantsHtml(request))
        return promptAgain(challengeToken ? '2fa_invalid' : '2fa', request)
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
    // Cross-process SQLite in-flight lock so concurrent workers cannot race verification on the same challenge.
    if (!opsKvSetIfAbsent(NS_2FA_INFLIGHT, attemptKey, 1, 15)) {
      return Response.json({ ok: false, message: 'Verification already in progress; try again.' }, { status: 429, headers: PRIVATE_HEADERS })
    }

    let validCode = false
    let rateLimited = false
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
          lockedHeaders.set('Location', localizedLocation('/login?e=failed', request))
          return new Response(null, { status: 303, headers: lockedHeaders })
        }
        lockedHeaders.set('Content-Type', 'application/json')
        return new Response(JSON.stringify({ ok: false, message: 'Too many invalid 2FA attempts; please sign in again.' }), { status: 429, headers: lockedHeaders })
      }

      try {
        validCode = Boolean(AUTHENTICATOR_CODE.test(code)
          ? await verifyTwoFactorLoginCode(pendingUserId, code)
          : await verifyTwoFactorRecoveryCode(pendingUserId, code))
      }
      catch (err) {
        const status = (err as { statusCode?: number, status?: number })?.statusCode ?? (err as { status?: number })?.status
        const msg = err instanceof Error ? err.message : ''
        if (status === 429 || /too many|rate limit/i.test(msg)) {
          rateLimited = true
        }
        validCode = false
      }

      if (rateLimited) {
        if (wantsHtml(request))
          return seeOther('/login?e=locked', request)
        return Response.json({ ok: false, message: 'Too many invalid 2FA attempts; try again later.' }, { status: 429, headers: PRIVATE_HEADERS })
      }

      if (!validCode) {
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
        if (wantsHtml(request))
          return promptAgain('2fa_invalid', request)
        return Response.json({ ok: false, message: 'Invalid 2FA verification code.' }, { status: 401, headers: PRIVATE_HEADERS })
      }

      // Enforce passkey-only sign-in policy even on 2FA completion.
      if (await passkeySignInRequired(pendingUserId)) {
        await consumeTwoFactorChallenge(challengeToken).catch(() => null)
        opsKvDelete(NS_2FA_ATTEMPTS, attemptKey)
        if (wantsHtml(request))
          return seeOther('/login?e=passkey', request)
        return Response.json(passkeySignInRefusal(), { status: 403, headers: PRIVATE_HEADERS })
      }
    }
    finally {
      try {
        opsKvDelete(NS_2FA_INFLIGHT, attemptKey)
      }
      catch {}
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
        ? { Location: localizedLocation(nextPath(request), request) }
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
