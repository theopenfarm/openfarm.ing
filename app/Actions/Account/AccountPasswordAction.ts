import { Action } from '@stacksjs/actions'
import { changePassword } from '@stacksjs/auth'
import { sendPasswordChangedEmail } from '../../Mail/AccountEmails'
import { acceptAccountForm, accountHolder, auditAccountChange, refuseAccountForm } from '../../Support/account-form'
import { accountPreferences } from '../../Support/account-preferences'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { currentSessionTokenId } from '../../Support/session'

/**
 * `POST /api/account/password`: change a password the person knows.
 *
 * The framework checks the current password and its policy, then ends every
 * other session, reset link and token. This session stays, when it can be
 * told apart from the others; when it cannot, the person signs in again. An
 * account made through Google or Apple has no password it knows: the reset
 * link on `/forgot-password` sets one.
 */
export default new Action({
  name: 'AccountPasswordAction',
  description: 'Change the password of the signed-in account and end its other sessions',
  method: 'POST',

  async handle(request: RequestInstance) {
    const farmer = await accountHolder(request, 'account-password', 20)
    if (farmer instanceof Response)
      return farmer
    const password = String(request.get('password') ?? '')
    if (password !== String(request.get('password_confirmation') ?? ''))
      return refuseAccountForm(request, 'password_mismatch', 422, 'The two new passwords do not match.')

    const keepTokenId = await currentSessionTokenId(farmer.id, request as unknown as { headers?: Headers })
    const result = await changePassword(farmer.id, String(request.get('current_password') ?? ''), password, {
      keepTokenId,
      notify: async account => await sendPasswordChangedEmail(account.email, (await accountPreferences(account.id)).locale),
    })
    if (!result.success) {
      if (result.reason !== 'invalid-new-password')
        return refuseAccountForm(request, 'password_current', 401, 'The current password is not right.')
      const code = result.rule === 'breached' || result.rule === 'reused' ? `password_${result.rule}` : 'password_length'
      return refuseAccountForm(request, code, 422, result.message ?? 'Choose another password.')
    }

    closeHoldingStreamsForUser(farmer.id, keepTokenId ? { exceptTokenId: keepTokenId } : undefined)
    await auditAccountChange(request, farmer, 'account.password_changed')
    return result.keptTokenId === null && wantsHtml(request)
      ? seeOther('/login?reset=1', request)
      : acceptAccountForm(request, 'password_changed', 'Password changed. Every other session has ended.')
  },
})
