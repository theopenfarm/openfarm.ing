import { Action } from '@stacksjs/actions'
import { changePassword } from '@stacksjs/auth'
import { passwordChangePending } from '@stacksjs/auth/password-change'
import { sendPasswordChangedEmail } from '../../Mail/AccountEmails'
import { acceptAccountForm, accountHolder, auditAccountChange, refuseAccountForm } from '../../Support/account-form'
import { accountPreferences } from '../../Support/account-preferences'
import { seeOther, signInTarget, wantsHtml } from '../../Support/formResponse'
import { closeHoldingStreamsForUser } from '../../Support/realtime/stream-hub'
import { currentSessionTokenId, passwordHolder } from '../../Support/session'

/**
 * `POST /api/account/password`: change a password the person knows.
 *
 * The framework checks the current password and its policy, then ends every
 * other session, reset link and token. This session stays, when it can be
 * told apart from the others; when it cannot, the person signs in again. An
 * account made through Google or Apple has no password it knows: the reset
 * link on `/forgot-password` sets one.
 *
 * Somebody whose password was chosen for them sends this from
 * `/password/change`, returns there when it is refused, and goes on to where
 * they were headed once it is theirs.
 */
export default new Action({
  name: 'AccountPasswordAction',
  description: 'Change the password of the signed-in account and end its other sessions',
  method: 'POST',

  async handle(request: RequestInstance) {
    const farmer = await accountHolder(request, 'account-password', 20, request => passwordHolder(request ?? {}))
    if (farmer instanceof Response)
      return farmer
    const first = await passwordChangePending(farmer.id)
    const next = signInTarget(request.get('next'))
    const refuse = (code: string, status: number, message: string): Response => {
      if (!first || !wantsHtml(request))
        return refuseAccountForm(request, code, status, message)
      const back = new URLSearchParams({ e: code, ...(next ? { next } : {}) })
      return seeOther(`/password/change?${back}`, request)
    }
    const password = String(request.get('password') ?? '')
    if (password !== String(request.get('password_confirmation') ?? ''))
      return refuse('password_mismatch', 422, 'The two new passwords do not match.')

    const keepTokenId = await currentSessionTokenId(farmer.id, request as unknown as { headers?: Headers })
    const result = await changePassword(farmer.id, String(request.get('current_password') ?? ''), password, {
      keepTokenId,
      notify: async account => await sendPasswordChangedEmail(account.email, (await accountPreferences(account.id)).locale),
    })
    if (!result.success) {
      if (result.reason !== 'invalid-new-password')
        return refuse('password_current', 401, 'The current password is not right.')
      const code = result.rule === 'breached' || result.rule === 'reused' ? `password_${result.rule}` : 'password_length'
      return refuse(code, 422, result.message ?? 'Choose another password.')
    }

    closeHoldingStreamsForUser(farmer.id, keepTokenId ? { exceptTokenId: keepTokenId } : undefined)
    await auditAccountChange(request, farmer, 'account.password_changed')
    if (result.keptTokenId === null && wantsHtml(request))
      return seeOther('/login?reset=1', request)
    return first && wantsHtml(request)
      ? seeOther(next || '/dashboard', request)
      : acceptAccountForm(request, 'password_changed', 'Password changed. Every other session has ended.')
  },
})
