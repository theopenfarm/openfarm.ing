import { Action } from '@stacksjs/actions'
import { getTwoFactorState } from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { isSafeRelativeRedirectPath, seeOther, wantsHtml } from '../../Support/formResponse'
import { checkAccountHolder, isRecoveryCode, readSecondFactorCode } from '../../Support/reauthenticate'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requestSessionToken, userFromNativeRequest } from '../../Support/session'
import { holdAfterRecovery, noteCredentialCheck, releaseCheck, STEP_UP_SECONDS } from '../../Support/step-up'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/auth/confirm`: prove again who is signed in, with the
 * authenticator or a recovery code when two-factor sign-in is on, else the
 * password. Opens the protected actions (`app/Support/step-up.ts`) to this
 * session for five minutes.
 */
export default new Action({
  name: 'ConfirmAccessAction',
  description: 'Confirm the password or second factor of the signed-in farmer for the next five minutes',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('auth-confirm', 20).per('minute')

    const html = wantsHtml(request)
    const rawNext = String(request.get('next') ?? '').trim()
    const next = rawNext && isSafeRelativeRedirectPath(rawNext) && !rawNext.startsWith('/api/') ? rawNext : '/dashboard'
    const back = (reason: string) => seeOther(`/account/confirm?e=${reason}&next=${encodeURIComponent(next)}`, request)

    const carrier = request as unknown as { headers: Headers }
    const farmer = await userFromNativeRequest(carrier)
    const token = requestSessionToken(carrier)
    if (!farmer?.id || !token) {
      return html
        ? seeOther(`/login?next=${encodeURIComponent(next)}`, request)
        : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    }

    const step = { action: 'confirm', token } as const
    const checked = await checkAccountHolder(Number(farmer.id), request, step)
    if (!checked.ok) {
      if (html)
        return back(checked.reason)
      if (checked.reason === 'locked') {
        return Response.json({ ok: false, message: 'Too many attempts. Try again later.' }, {
          status: 429,
          headers: { ...PRIVATE_JSON, 'Retry-After': String(checked.retryAfter) },
        })
      }
      return checked.reason === 'missing'
        ? Response.json({ ok: false, message: 'Send the password, or the code when two-factor sign-in is on.' }, { status: 422, headers: PRIVATE_JSON })
        : Response.json({ ok: false, message: 'That password or code is not right.' }, { status: 401, headers: PRIVATE_JSON })
    }

    noteCredentialCheck(token, Number(farmer.id))
    releaseCheck(step)
    if (isRecoveryCode(readSecondFactorCode(request)) && (await getTwoFactorState(Number(farmer.id))).enabled)
      holdAfterRecovery(token, Number(farmer.id))
    return html
      ? seeOther(next, request)
      : Response.json({ ok: true, valid_for_seconds: STEP_UP_SECONDS }, { headers: PRIVATE_JSON })
  },
})
