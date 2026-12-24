import type { GateUser } from '@stacksjs/auth'
import { defineGates } from '@stacksjs/auth'
import { isStaff } from './Support/staff-access'

/**
 * Authorization Gates Configuration.
 *
 * Decide admin privileges by explicit RBAC role rather than email domain
 * (anyone can self-register an unverified email).
 */
export const gates = {
  'access-admin': async (user: GateUser | null) => isStaff(user?.id),
  'edit-settings': async (user: GateUser | null) => isStaff(user?.id),
  'view-dashboard': (user: GateUser | null) => user !== null,
}

export const policies = {}
export const before: Array<(user: GateUser | null, ability: string, args: any[]) => boolean | null | Promise<boolean | null>> = []
export const after: Array<(user: GateUser | null, ability: string, result: boolean, args: any[]) => boolean | void | Promise<boolean | void>> = []

export default defineGates({ gates, policies, before, after })
