import { Action } from '@stacksjs/actions'
import { confirmUserPassword, emailChangeExpiryMinutes, EmailChangeError, greetingName, requestEmailChange } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { composeAddressChangeEmail } from '../../Mail/AccountEmails'
import { acceptAccountForm, accountHolder, refuseAccountForm } from '../../Support/account-form'
import { requestLocale, savedAccountLocale } from '../../Support/account-preferences'
import { withOwnWording } from '../../Support/framework-mail'

/**
 * `POST /api/account/email`: ask to move the account to another address.
 *
 * Whoever holds the address can reset the password, so the current password
 * is asked for, and nothing changes until the link sent to the new address is
 * followed (`AccountEmailConfirmAction`).
 */
export default new Action({
  name: 'AccountEmailAction',
  description: 'Send a confirmation link to a new email address for the signed-in account',
  method: 'POST',

  async handle(request: RequestInstance) {
    const farmer = await accountHolder(request, 'account-email', 10)
    if (farmer instanceof Response)
      return farmer
    if (!await confirmUserPassword(farmer.id, String(request.get('password') ?? '')))
      return refuseAccountForm(request, 'email_password', 401, 'The current password is not right.')
    try {
      const locale = await savedAccountLocale(farmer.id) ?? requestLocale(request)
      await withOwnWording(async (message) => {
        const link = String(message.text ?? '').match(/https?:\/\/\S+/)?.[0]
        return link
          ? await composeAddressChangeEmail({ name: greetingName(farmer.name) ?? '', url: locale === 'en' ? link : `${link}?lang=${locale}`, expireMinutes: emailChangeExpiryMinutes(), locale })
          : null
      }, () => requestEmailChange(farmer.id, request.get('email')))
    }
    catch (error) {
      if (!(error instanceof EmailChangeError)) {
        log.error(`[account-email] could not send the confirmation link for user ${farmer.id}: ${error instanceof Error ? error.message : String(error)}`)
        return refuseAccountForm(request, 'email_send', 503, 'The confirmation link could not be sent. Nothing was changed; try again shortly.')
      }
      if (error.reason === 'same-email')
        return refuseAccountForm(request, 'email_same', 422, 'That is already the address of this account.')
      // An address another account uses gets the same answer as a free one, so
      // this form does not tell who has an account.
      if (error.reason !== 'taken')
        return refuseAccountForm(request, 'email_invalid', 422, 'Enter a valid email address.')
    }
    return acceptAccountForm(request, 'email_sent', 'If no other account uses that address, a confirmation link is on its way to it.')
  },
})
