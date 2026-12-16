import type { GateUser } from '@stacksjs/auth'
import { defineGates } from '@stacksjs/auth'
import { hasAnyRole } from '@stacksjs/auth/rbac'

const ADMIN_ROLES = ['admin', 'superadmin', 'super-admin', 'owner']

async function holdsAdminRole(user: GateUser | null): Promise<boolean> {
  const id = Number(user?.id)
  if (!Number.isInteger(id) || id <= 0)
    return false
  return await hasAnyRole({ id }, ADMIN_ROLES)
}

/**
 * Authorization Gates Configuration.
 *
 * Decide admin privileges by explicit RBAC role rather than email domain
 * (anyone can self-register an unverified email).
 */
export const gates = {
  'access-admin': async (user: GateUser | null) => holdsAdminRole(user),
  'edit-settings': async (user: GateUser | null) => holdsAdminRole(user),
  'view-dashboard': (user: GateUser | null) => user !== null,
}

export const policies = {}
export const before: Array<(user: GateUser | null, ability: string, args: any[]) => boolean | null | Promise<boolean | null>> = []
export const after: Array<(user: GateUser | null, ability: string, result: boolean, args: any[]) => boolean | void | Promise<boolean | void>> = []

export default defineGates({ gates, policies, before, after })
