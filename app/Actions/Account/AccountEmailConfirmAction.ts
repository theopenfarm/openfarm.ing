import { Action } from '@stacksjs/actions'
import { confirmEmailChange, EmailChangeError, findAuthUserRowByEmail } from '@stacksjs/auth'
import { rateLimit } from '@stacksjs/router'
import { composeAddressChangedEmail } from '../../Mail/AccountEmails'
import { auditAccountChange } from '../../Support/account-form'
import { savedAccountLocale } from '../../Support/account-preferences'
import { mailLinkRedirect, wantsHtml } from '../../Support/formResponse'
import { withOwnWording } from '../../Support/framework-mail'
import { siteLocale } from '../../Support/translations'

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
    const go = mailLinkRedirect(request)
    try {
      const changed = await withOwnWording(async (message) => {
        const moved = String(message.text ?? '').match(/\S+@\S+(?=\.\s)/)?.[0]
        const account = moved ? await findAuthUserRowByEmail(moved) : undefined
        return moved && account
          ? await composeAddressChangedEmail(moved, await savedAccountLocale(Number(account.id)) ?? siteLocale(request.get('lang')))
          : null
      }, () => confirmEmailChange(request.getParam('token')))
      await auditAccountChange(request, { id: changed.userId, email: changed.email }, 'account.email_changed')
      return wantsHtml(request)
        ? go('/account?ok=email_changed')
        : Response.json({ ok: true, message: 'Email address changed.' }, { headers: PRIVATE_JSON })
    }
    catch (error) {
      if (!(error instanceof EmailChangeError))
        throw error
      return wantsHtml(request)
        ? go('/account?e=email_link')
        : Response.json({ ok: false, code: 'email_link', message: 'This link is not valid any more.' }, { status: 422, headers: PRIVATE_JSON })
    }
  },
})
