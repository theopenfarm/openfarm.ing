import { findAuthUserRowByEmail } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { Job } from '@stacksjs/queue'
import { sendTeamInvitationEmail } from '../Mail/AccountEmails'
import { accountPreferences } from '../Support/account-preferences'
import { isGrantExpired, listTeamGrants } from '../Support/team/access'
import { siteLocale } from '../Support/translations'

/**
 * Tells somebody they were given a role on a holding: which one, until when,
 * and whether to sign in or to create an account with this address. A grant
 * revoked before the mail went out is not announced.
 */
export default new Job({
  name: 'SendTeamInvitation',
  description: 'Email somebody who was given a team role on a holding how to use it',
  queue: 'emails',
  tries: 3,
  backoff: 60,
  timeout: 30,

  async handle(payload: { farmId: number, grantId: string, inviter: string, locale?: string }) {
    const grant = listTeamGrants(payload.farmId).find(candidate => candidate.id === payload.grantId)
    if (!grant || grant.revokedAt || isGrantExpired(grant.expiresAt, Date.now()))
      return
    const farm = await db.selectFrom('farms').select(['name']).where('id', '=', payload.farmId).where('deleted_at', 'is', null).executeTakeFirst()
    if (!farm)
      return

    const account = await findAuthUserRowByEmail(grant.email)
    // Somebody with an account gets mail in their own language, anyone else in the owner's.
    const locale = account ? (await accountPreferences(Number(account.id))).locale : siteLocale(payload.locale)
    await sendTeamInvitationEmail({
      to: grant.email,
      locale,
      holding: String(farm.name),
      inviter: payload.inviter,
      role: grant.role,
      expiresAt: grant.expiresAt,
      hasAccount: Boolean(account),
    })
  },
})
