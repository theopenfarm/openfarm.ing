import { findAuthUserRowByEmail } from '@stacksjs/auth'
import { Job } from '@stacksjs/queue'
import { sendStaffInvitationEmail } from '../Mail/AccountEmails'
import { savedAccountLocale } from '../Support/account-preferences'
import { openInvitations } from '../Support/staff-invitations'
import { siteLocale } from '../Support/translations'

/** Tells somebody they were asked to become an administrator, unless it was taken back before the mail went out. */
export default new Job({
  name: 'SendStaffInvitation',
  description: 'Email somebody who was invited to become an administrator',
  queue: 'emails',
  tries: 3,
  backoff: 60,
  timeout: 30,

  async handle(payload: { invitationId: number, locale?: string }) {
    const invitation = (await openInvitations()).find(open => open.id === payload.invitationId)
    if (!invitation)
      return
    const account = await findAuthUserRowByEmail(invitation.email)
    const own = account ? await savedAccountLocale(Number(account.id)) : null
    await sendStaffInvitationEmail({ to: invitation.email, locale: own ?? siteLocale(payload.locale), inviter: invitation.invitedBy, expiresAt: invitation.expiresAt })
  },
})
