import { hasAnyRole } from '@stacksjs/auth/rbac'
import { log } from '@stacksjs/logging'
import { recordHoldingAudit } from './security/holding-audit'
import { opsKvUpdate } from './sqlite-kv'

/**
 * What Open Farming's own staff may see.
 *
 * An account with an administrator role reads every holding, to help a farmer
 * who calls and to check that flights and herd moves went well. It changes
 * nothing there: staff who own or co-manage a holding act on it through that,
 * like anybody else. The holding's own audit trail says who looked.
 */
export const ADMIN_ROLES = ['admin', 'superadmin', 'super-admin', 'owner']

/** The role shown for a holding a person sees only because they are staff. */
export const STAFF_ROLE = 'staff'

/**
 * Reads only. `calendar:read` is left out, because it hands out a private
 * subscription link that would outlive the visit.
 */
export const STAFF_PERMISSIONS: readonly string[] = [
  'fmis:read',
  'detections:read',
  'fields:read',
  'flights:read',
  'herding:read',
  'prescriptions:read',
  'security:read',
  'fleet:read',
  'sustainability:read',
]

/** Whether this account holds an administrator role. Fails closed. */
export async function isStaff(userId: unknown): Promise<boolean> {
  const id = Number(userId)
  if (!Number.isSafeInteger(id) || id <= 0)
    return false
  try {
    return await hasAnyRole({ id }, ADMIN_ROLES)
  }
  catch (error) {
    log.warn(`[staff-access] the roles of user ${id} could not be read: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/** Whether a signed-in account holds an administrator role AND has confirmed its email address. */
export async function isVerifiedStaff(person: { id?: unknown, emailVerified?: boolean } | null | undefined): Promise<boolean> {
  return Boolean(person?.emailVerified) && await isStaff(person?.id)
}

/** Whether a request only reads. One that does not say how it was sent counts as a change. */
export function onlyReads(request: { method?: string } | null | undefined): boolean {
  return request?.method === 'GET' || request?.method === 'HEAD'
}

const VIEWS_NS = 'staff_views'
const DAY_SECONDS = 86_400

/**
 * Note in the holding's audit trail that staff looked at it. Once a day per
 * person: the trail keeps a fixed number of entries, and a note for every page
 * would push out the ones that matter.
 */
export function noteStaffView(farmId: number, userId: number, now = Date.now()): void {
  try {
    const first = opsKvUpdate<number, boolean>(VIEWS_NS, `${farmId}:${userId}`, last => ({
      value: last ?? now,
      preserveExpiry: true,
      ttlSeconds: DAY_SECONDS,
      result: last === null,
    }), now)
    if (first)
      recordHoldingAudit(farmId, { actor: `staff:${userId}`, action: 'staff_view', target: `holding:${farmId}` })
  }
  catch (error) {
    log.warn(`[staff-access] a staff visit to holding ${farmId} was not noted: ${error instanceof Error ? error.message : String(error)}`)
  }
}
