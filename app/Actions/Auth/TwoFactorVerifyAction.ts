import { Action } from '@stacksjs/actions'
import { Auth, authCookie, consumeTwoFactorChallenge, verifyTwoFactorLoginCode } from '@stacksjs/auth'
import { createCsrfCookie, rateLimit } from '@stacksjs/router'
import { localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Pragma': 'no-cache' }

/**
 * `POST /api/auth/two-factor`
 *
 * Completes a browser or native TOTP 2FA login challenge initiated by
 * `SignInAction` (`requires_two_factor: true` / `/login?e=2fa`), issuing
 * the session auth cookie and rotating `X-CSRF-Token`.
 */
export default new Action({
  name: 'TwoFactorVerifyAction',
  description: 'Complete TOTP 2FA verification challenge and issue session cookie',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('two-factor-verify', 15).per('minute')

    const challengeToken = String(request.get('challenge_token') ?? '').trim()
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
    headers.append('Set-Cookie', authCookie(String(loginResult.token)))
    headers.append('Set-Cookie', csrfHeader)

    if (wantsHtml(request))
      return new Response(null, { status: 303, headers })

    return new Response(JSON.stringify({ ok: true, token: loginResult.token }), { status: 200, headers })
  },
})
