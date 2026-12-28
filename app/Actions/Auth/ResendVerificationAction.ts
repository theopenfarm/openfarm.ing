import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { requestLocale, savedAccountLocale } from '../../Support/account-preferences'
import { sendAddressConfirmation } from '../../Support/address-confirmation'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/auth/verification-notification`: mail the signed-in farmer a
 * fresh verification link.
 *
 * Every call sends a mail, so it is same-origin only, limited per caller, and
 * `sendAddressConfirmation()` itself refuses a second link within a minute.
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
      ? await db.selectFrom('users').where('id', '=', farmer.id).select(['id', 'email', 'email_verified_at']).executeTakeFirst()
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

    let result: Awaited<ReturnType<typeof sendAddressConfirmation>>
    try {
      const userId = Number(account.id)
      result = await sendAddressConfirmation(userId, await savedAccountLocale(userId) ?? requestLocale(request), { spaced: true })
    }
    catch (error) {
      log.error(`[ResendVerificationAction] verification mail for user ${account.id} failed: ${error instanceof Error ? error.message : String(error)}`)
      return html
        ? seeOther('/account?e=verify_send', request)
        : Response.json({ success: false, message: 'The verification mail could not be sent. Try again shortly.' }, { status: 503, headers: PRIVATE_JSON })
    }

    // The account exists and is unverified, so the one refusal left is the
    // one-minute spacing between links.
    if (result !== 'sent') {
      return html
        ? seeOther('/account?e=verify_wait', request)
        : Response.json({ success: false, message: 'Please wait a minute before requesting another link.' }, { status: 429, headers: PRIVATE_JSON })
    }

    return html
      ? seeOther('/account?ok=verification_sent', request)
      : Response.json({ success: true, message: 'Verification email sent.' }, { headers: PRIVATE_JSON })
  },
})
