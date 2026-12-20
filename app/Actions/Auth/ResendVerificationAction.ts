import { Action } from '@stacksjs/actions'
import { resendVerificationEmail } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/auth/verification-notification`: mail the signed-in farmer a
 * fresh verification link.
 *
 * Every call sends a mail, so it is same-origin only, limited per caller, and
 * `resendVerificationEmail()` itself refuses a second link within a minute.
 * The address is the account's own row; nothing in the request can redirect
 * the mail elsewhere.
 */
export default new Action({
  name: 'ResendVerificationAction',
  description: 'Send the signed-in farmer a new email verification link',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('verification-resend', 6).per('minute')

    const html = wantsHtml(request)
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    const account = farmer?.id
      ? await db.selectFrom('users').where('id', '=', farmer.id).select(['id', 'email', 'name', 'email_verified_at']).executeTakeFirst()
      : undefined

    if (!account || typeof account.email !== 'string' || !account.email) {
      return html
        ? seeOther('/login', request)
        : Response.json({ success: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    }

    if (account.email_verified_at) {
      return html
        ? seeOther('/account?ok=email_verified', request)
        : Response.json({ success: true, message: 'Email is already verified.' }, { headers: PRIVATE_JSON })
    }

    let result: { success: boolean, message?: string }
    try {
      result = await resendVerificationEmail({
        id: Number(account.id),
        email: account.email,
        name: typeof account.name === 'string' ? account.name : undefined,
        email_verified_at: null,
      })
    }
    catch (error) {
      log.error(`[ResendVerificationAction] verification mail for user ${account.id} failed: ${error instanceof Error ? error.message : String(error)}`)
      return html
        ? seeOther('/account?e=verify_send', request)
        : Response.json({ success: false, message: 'The verification mail could not be sent. Try again shortly.' }, { status: 503, headers: PRIVATE_JSON })
    }

    // The account exists and is unverified, so the one refusal left is the
    // framework's one-minute spacing between links.
    if (!result.success) {
      return html
        ? seeOther('/account?e=verify_wait', request)
        : Response.json({ success: false, message: result.message ?? 'Please wait a minute before requesting another link.' }, { status: 429, headers: PRIVATE_JSON })
    }

    return html
      ? seeOther('/account?ok=verification_sent', request)
      : Response.json({ success: true, message: 'Verification email sent.' }, { headers: PRIVATE_JSON })
  },
})
