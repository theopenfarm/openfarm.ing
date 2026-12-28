import { Action } from '@stacksjs/actions'
import { verifyEmail } from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { userFromNativeRequest } from '../../Support/session'
import { takeSignUpTarget } from '../../Support/sign-up-target'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `GET /api/auth/verify-email/{id}/{token}`: the link the verification mail
 * carries (`config.auth.emailVerification.url`).
 *
 * The token in the path is the credential: `verifyEmail()` checks it against
 * the HMAC stored for that user, consumes it once and refuses it after it
 * expires. A link is opened in a browser, so the outcome lands on the account
 * page, or on the sign-in page when nobody is signed in, as `?ok=email_verified` or `?e=verify_link`; a JSON client gets the
 * same outcome as a status code. Somebody who was on their way to a page when
 * they signed up goes on to it.
 */
export default new Action({
  name: 'VerifyEmailAction',
  description: 'Confirm a farmer email address from the link in the verification mail',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('verify-email', 10).per('minute')

    const html = wantsHtml(request)
    const landing = html && await userFromNativeRequest(request as unknown as { headers: Headers }) ? '/account' : '/login'
    const userId = holdingId(request.getParam('id'))
    const token = String(request.getParam('token') ?? '')

    // The framework token is 64 hex characters; anything else cannot match and
    // is not worth a database round trip.
    if (userId === null || !/^[a-f0-9]{64}$/i.test(token)) {
      return html
        ? seeOther(`${landing}?e=verify_link`, request)
        : Response.json({ success: false, message: 'Invalid verification link.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const result = await verifyEmail(userId, token)

    if (!result.success) {
      return html
        ? seeOther(`${landing}?e=verify_link`, request)
        : Response.json({ success: false, message: result.message ?? 'Invalid verification link.' }, { status: 422, headers: PRIVATE_JSON })
    }

    const next = takeSignUpTarget(userId)
    if (html && next)
      return seeOther(landing === '/login' ? `/login?ok=email_verified&next=${encodeURIComponent(next)}` : next, request)

    return html
      ? seeOther(`${landing}?ok=email_verified`, request)
      : Response.json({ success: true, message: 'Email verified.' }, { headers: PRIVATE_JSON })
  },
})
