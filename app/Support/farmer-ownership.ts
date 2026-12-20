import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { listDelegatedGrantsForEmail } from './team/access'

/**
 * Ownership is derived afresh from the server-authenticated caller, merging
 * directly owned holdings with verified-email, holding-wide owner/co_manager
 * delegated grants. Restricted roles (agronomist, contractor, night_watch) and
 * field-scoped grants must go through `evaluateFarmRoleAccess()`.
 */
function hasVerifiedEmail(user: object): boolean {
  const u = user as { emailVerified?: unknown, email_verified_at?: unknown }
  return Boolean(u.emailVerified === true || (typeof u.email_verified_at === 'string' && u.email_verified_at.trim().length > 0))
}

export async function ownedFarmIds(user: unknown): Promise<number[]> {
  if (!user || typeof user !== 'object' || !('id' in user))
    return []

  const userId = holdingId(user.id)
  if (userId === null)
    return []

  const ids = new Set<number>()
  try {
    const { default: Farm } = await import('../Models/Farm')
    const farms = await Farm.where('user_id', userId).orderBy('id', 'asc').get()
    for (const farm of farms) {
      const id = Number(farm.id)
      if (Number.isSafeInteger(id) && id > 0)
        ids.add(id)
    }
  }
  catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!/no such table|does not exist/i.test(msg)) {
      log.error(`[farmer-ownership] ownedFarmIds query failed for user ${userId}: ${msg}`)
      throw err
    }
  }

  const email = 'email' in user && typeof (user as { email?: unknown }).email === 'string'
    ? (user as { email: string }).email
    : ''
  if (email && hasVerifiedEmail(user)) {
    for (const grant of listDelegatedGrantsForEmail(email)) {
      const isUnrestrictedHoldingManager = (grant.role === 'owner' || grant.role === 'co_manager')
        && (!grant.fieldIds || grant.fieldIds.length === 0)
      if (isUnrestrictedHoldingManager && Number.isSafeInteger(grant.farmId) && grant.farmId > 0)
        ids.add(grant.farmId)
    }
  }

  return [...ids]
}

/**
 * The holdings `userId` owns outright: `farms.user_id` is theirs. Delegated
 * grants are left out on purpose, because a co-manager acts on another
 * farmer's holding and deleting their own account must never reach it.
 * Soft-deleted holdings count, since their rows are still this person's.
 *
 * Fails closed: an unreadable table throws instead of answering "none", so a
 * caller deleting data never mistakes an outage for an empty account.
 */
export async function holdingsOwnedOutright(userId: number): Promise<number[]> {
  const id = holdingId(userId)
  if (id === null)
    return []
  const rows = await db.selectFrom('farms').select(['id']).where('user_id', '=', id).orderBy('id', 'asc').execute()
  return rows.map(row => Number(row.id)).filter(farmId => Number.isSafeInteger(farmId) && farmId > 0)
}

/** Resolve owned mission IDs lightweightly without loading full Mission rows. */
export async function ownedMissionIds(user: unknown): Promise<number[]> {
  const farms = await ownedFarmIds(user)
  if (farms.length === 0)
    return []

  const rows = await db.selectFrom('missions')
    .select(['id'])
    .where('farm_id', 'in', farms)
    .execute()
  return rows.map(row => Number(row.id)).filter(id => Number.isSafeInteger(id) && id > 0)
}

/** Reject coercible, ambiguous, fractional and unsafe selector values. */
export function holdingId(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)))
    return null

  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}
