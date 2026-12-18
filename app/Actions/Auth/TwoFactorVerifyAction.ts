import { Action } from '@stacksjs/actions'
import { Auth, authCookie, consumeTwoFactorChallenge, verifyTwoFactorLoginCode } from '@stacksjs/auth'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' }
const TWO_FACTOR_COOKIE = 'of_2fa_challenge'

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
    if (wantsHtml(request) && !isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('two-factor-verify', 15).per('minute')

    const cookieChallenge = readTwoFactorCookie(request as unknown as { headers?: Headers })
    const challengeToken = (cookieChallenge || String(request.get('challenge_token') ?? '')).trim()
    const code = String(request.get('code') ?? '').replace(/\s+/g, '')

    if (!challengeToken || !/^\d{6,8}$/.test(code)) {
      if (wantsHtml(request))
        return seeOther('/login?e=2fa', request)
      return Response.json({ ok: false, message: 'Provide a valid 6-digit verification code and challenge token.' }, { status: 422, headers: PRIVATE_HEADERS })
    }

    const userId = await consumeTwoFactorChallenge(challengeToken).catch(() => null)
    if (!userId) {
      if (wantsHtml(request))
        return seeOther('/login?e=failed', request)
      return Response.json({ ok: false, message: '2FA challenge expired or invalid.' }, { status: 401, headers: PRIVATE_HEADERS })
    }

    const validCode = await verifyTwoFactorLoginCode(Number(userId), code).catch(() => false)
    if (!validCode) {
      if (wantsHtml(request))
        return seeOther('/login?e=2fa', request)
      return Response.json({ ok: false, message: 'Invalid 2FA verification code.' }, { status: 401, headers: PRIVATE_HEADERS })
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
