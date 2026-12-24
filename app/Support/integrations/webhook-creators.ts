import { db } from '@stacksjs/database'
import { evaluateFarmRoleAccess } from '../dashboard'
import { listWebhooksForFarm, pauseWebhooksOf } from './webhooks'

/**
 * A webhook sends a holding's alerts to an address somebody chose. When that
 * person may no longer manage webhooks there, their webhooks stop, until
 * somebody who may looks at the address and resumes them.
 */
export async function pauseWebhooksOfFormerMembers(farmId: number): Promise<number> {
  const creators = new Set(listWebhooksForFarm(farmId).filter(hook => hook.active && hook.createdByUserId).map(hook => hook.createdByUserId!))
  let paused = 0
  for (const userId of creators) {
    const user = await db.primary.selectFrom('users').where('id', '=', userId).select(['email']).executeTakeFirst() as { email?: string } | undefined
    // The grant itself decides; whether the address is still confirmed does not change who set this up.
    const access = await evaluateFarmRoleAccess(userId, user?.email, farmId, 'webhooks:manage', null, true)
    if (!access.allowed)
      paused += pauseWebhooksOf(farmId, userId)
  }
  return paused
}
