import { Action } from '@stacksjs/actions'
import { confirmEmailChange, EmailChangeError } from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { auditAccountChange } from '../../Support/account-form'
import { seeOther, wantsHtml } from '../../Support/formResponse'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * `GET /api/account/email/confirm/{token}`: the link sent to a new address
 * (`config.auth.emailChange.url`). The signed token is the credential; the
 * framework applies the change once, marks the address verified and tells the
 * previous one.
 */
export default new Action({
  name: 'AccountEmailConfirmAction',
  description: 'Move an account to a new email address from the link sent there',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('account-email-confirm', 20).per('minute')
    try {
      const changed = await confirmEmailChange(request.getParam('token'))
      await auditAccountChange(request, { id: changed.userId, email: changed.email }, 'account.email_changed')
      return wantsHtml(request)
        ? seeOther('/account?ok=email_changed', request)
        : Response.json({ ok: true, message: 'Email address changed.' }, { headers: PRIVATE_JSON })
    }
    catch (error) {
      if (!(error instanceof EmailChangeError))
        throw error
      return wantsHtml(request)
        ? seeOther('/account?e=email_link', request)
        : Response.json({ ok: false, code: 'email_link', message: 'This link is not valid any more.' }, { status: 422, headers: PRIVATE_JSON })
    }
  },
})
