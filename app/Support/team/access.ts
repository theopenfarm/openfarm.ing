import { randomBytes } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * SQLite-persisted Multi-User Farm Team Delegation & Scoped Access Grants.
 */

export type FarmTeamRole = 'owner' | 'co_manager' | 'agronomist' | 'contractor' | 'night_watch'

export interface FarmTeamMemberGrant {
  id: string
  farmId: number
  email: string
  displayName: string
  role: FarmTeamRole
  fieldIds: number[] | null
  expiresAt: string | null
  invitedByUserId: number
  createdAt: string
  revokedAt: string | null
}

export const FARM_ROLE_PERMISSIONS: Record<FarmTeamRole, readonly string[]> = {
  owner: ['*'],
  co_manager: ['fields:write', 'flights:write', 'detections:write', 'herding:authorise', 'security:write', 'sustainability:read', 'fleet:read'],
  agronomist: ['fields:read', 'detections:write', 'prescriptions:read', 'sustainability:read'],
  contractor: ['fields:read', 'flights:read', 'prescriptions:read', 'fleet:read'],
  night_watch: ['security:read', 'security:respond', 'emergency:halt'],
}

const NS_TEAM = 'team:grants'
const MAX_ACTIVE_GRANTS_PER_FARM = 50

function loadGrants(farmId: number): FarmTeamMemberGrant[] {
  return opsKvGet<FarmTeamMemberGrant[]>(NS_TEAM, String(farmId)) ?? []
}

function saveGrants(farmId: number, list: FarmTeamMemberGrant[]): void {
  opsKvSet(NS_TEAM, String(farmId), list)
}

export function listTeamGrants(farmId: number): FarmTeamMemberGrant[] {
  return loadGrants(farmId)
}

export function listDelegatedGrantsForEmail(email: string, now = new Date()): FarmTeamMemberGrant[] {
  const clean = email.trim().toLowerCase()
  if (!clean)
    return []
  const nowMs = now.getTime()
  const out: FarmTeamMemberGrant[] = []
  for (const row of opsKvList<FarmTeamMemberGrant[]>(NS_TEAM)) {
    for (const grant of row.value) {
      if (grant.email !== clean || grant.revokedAt)
        continue
      if (grant.expiresAt && new Date(grant.expiresAt).getTime() <= nowMs)
        continue
      out.push(grant)
    }
  }
  return out
}

export function grantFarmTeamAccess(input: {
  farmId: number
  email: string
  displayName: string
  role: FarmTeamRole
  fieldIds?: number[] | null
  validDays?: number
  invitedByUserId: number
  now?: Date
}): { ok: true, grant: FarmTeamMemberGrant } | { ok: false, error: string } {
  const email = input.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: 'Valid email address is required.' }

  if (!Object.prototype.hasOwnProperty.call(FARM_ROLE_PERMISSIONS, input.role))
    return { ok: false, error: 'Invalid team role.' }

  if (input.role === 'owner')
    return { ok: false, error: 'Owner role cannot be delegated via team access grants.' }

  const list = loadGrants(input.farmId)
  const activeCount = list.filter(g => !g.revokedAt).length
  if (activeCount >= MAX_ACTIVE_GRANTS_PER_FARM)
    return { ok: false, error: `Maximum of ${MAX_ACTIVE_GRANTS_PER_FARM} active team grants per holding reached.` }

  const now = input.now ?? new Date()
  const grant: FarmTeamMemberGrant = {
    id: `mbr_${randomBytes(6).toString('hex')}`,
    farmId: input.farmId,
    email,
    displayName: input.displayName.trim().slice(0, 120) || email.split('@')[0] || 'Member',
    role: input.role,
    fieldIds: input.fieldIds && input.fieldIds.length > 0 ? [...new Set(input.fieldIds)].slice(0, 100) : null,
    expiresAt: input.validDays && Number.isFinite(input.validDays) && input.validDays > 0
      ? new Date(now.getTime() + Math.min(365, input.validDays) * 86_400_000).toISOString()
      : null,
    invitedByUserId: input.invitedByUserId,
    createdAt: now.toISOString(),
    revokedAt: null,
  }

  list.unshift(grant)
  saveGrants(input.farmId, list)
  return { ok: true, grant }
}

export function revokeFarmTeamAccess(farmId: number, grantId: string): boolean {
  const list = loadGrants(farmId)
  const grant = list.find(g => g.id === grantId)
  if (!grant)
    return false
  grant.revokedAt = new Date().toISOString()
  saveGrants(farmId, list)
  return true
}

export function hasFarmPermission(
  grant: FarmTeamMemberGrant,
  permission: string,
  fieldId?: number | null,
  now = new Date(),
): boolean {
  if (grant.revokedAt)
    return false
  if (grant.expiresAt && new Date(grant.expiresAt).getTime() <= now.getTime())
    return false
  if (grant.fieldIds && grant.fieldIds.length > 0) {
    if (fieldId === null || fieldId === undefined || !grant.fieldIds.includes(fieldId))
      return false
  }
  const perms = FARM_ROLE_PERMISSIONS[grant.role] ?? []
  return perms.includes('*') || perms.includes(permission)
}
