import { randomBytes } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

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

/**
 * Single canonical RBAC role-to-scope map shared across team delegation,
 * dashboard loaders, and holding-scoped API authorization.
 */
export const FARM_ROLE_PERMISSIONS: Record<FarmTeamRole, readonly string[]> = {
  owner: ['*'],
  co_manager: [
    'fmis:read',
    'fmis:write',
    'detections:read',
    'detections:write',
    'fields:read',
    'fields:write',
    'flights:read',
    'flights:write',
    'herding:read',
    'herding:authorise',
    'prescriptions:read',
    'prescriptions:write',
    'security:read',
    'security:write',
    'security:respond',
    'emergency:halt',
    'fleet:read',
    'calendar:read',
    'sustainability:read',
    'webhooks:manage',
  ],
  agronomist: [
    'fmis:read',
    'fields:read',
    'detections:read',
    'detections:write',
    'prescriptions:read',
    'sustainability:read',
  ],
  contractor: [
    'fmis:read',
    'fields:read',
    'flights:read',
    'detections:read',
    'prescriptions:read',
    'fleet:read',
  ],
  night_watch: ['security:read', 'security:respond', 'emergency:halt'],
}

const NS_TEAM = 'team:grants'
const NS_TEAM_EMAIL_INDEX = 'team:email_index'
const MAX_ACTIVE_GRANTS_PER_FARM = 50

function isGrantExpired(expiresAt: string | null | undefined, nowMs: number): boolean {
  if (!expiresAt)
    return false
  const expMs = Date.parse(expiresAt)
  return !Number.isFinite(expMs) || expMs <= nowMs
}

function loadGrants(farmId: number): FarmTeamMemberGrant[] {
  return opsKvGet<FarmTeamMemberGrant[]>(NS_TEAM, String(farmId)) ?? []
}

function saveGrants(farmId: number, list: FarmTeamMemberGrant[]): void {
  opsKvSet(NS_TEAM, String(farmId), list)
}

function indexEmailFarm(email: string, farmId: number): void {
  const existing = opsKvGet<number[]>(NS_TEAM_EMAIL_INDEX, email) ?? []
  if (!existing.includes(farmId)) {
    opsKvSet(NS_TEAM_EMAIL_INDEX, email, [...existing, farmId])
  }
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
  const indexedFarmIds = opsKvGet<number[]>(NS_TEAM_EMAIL_INDEX, clean)
  if (indexedFarmIds !== null) {
    for (const farmId of indexedFarmIds) {
      for (const grant of loadGrants(farmId)) {
        if (grant.email !== clean || grant.revokedAt || isGrantExpired(grant.expiresAt, nowMs))
          continue
        out.push(grant)
      }
    }
    return out
  }
  // Fallback one-time scan for pre-index legacy entries, then backfill the secondary index.
  const discoveredFarmIds = new Set<number>()
  for (const row of opsKvList<FarmTeamMemberGrant[]>(NS_TEAM)) {
    for (const grant of row.value) {
      if (grant.email !== clean)
        continue
      discoveredFarmIds.add(grant.farmId)
      if (grant.revokedAt || isGrantExpired(grant.expiresAt, nowMs))
        continue
      out.push(grant)
    }
  }
  if (discoveredFarmIds.size > 0)
    opsKvSet(NS_TEAM_EMAIL_INDEX, clean, [...discoveredFarmIds])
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

  const now = input.now ?? new Date()
  const nowMs = now.getTime()

  return opsKvTransaction(() => {
    const list = loadGrants(input.farmId)
    // Exclude expired grants from the 50-grant cap so short-lived seasonal invitations don't permanently exhaust slots.
    const activeCount = list.filter(g => !g.revokedAt && !isGrantExpired(g.expiresAt, nowMs)).length
    if (activeCount >= MAX_ACTIVE_GRANTS_PER_FARM)
      return { ok: false as const, error: `Maximum of ${MAX_ACTIVE_GRANTS_PER_FARM} active team grants per holding reached.` }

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
    indexEmailFarm(email, input.farmId)
    return { ok: true as const, grant }
  })
}

export function revokeFarmTeamAccess(farmId: number, grantId: string): boolean {
  return opsKvTransaction(() => {
    const list = loadGrants(farmId)
    const grant = list.find(g => g.id === grantId)
    if (!grant)
      return false
    grant.revokedAt = new Date().toISOString()
    saveGrants(farmId, list)
    return true
  })
}

export function hasFarmPermission(
  grant: FarmTeamMemberGrant,
  permission: string,
  fieldId?: number | null,
  now = new Date(),
): boolean {
  if (grant.revokedAt || isGrantExpired(grant.expiresAt, now.getTime()))
    return false
  if (grant.fieldIds && grant.fieldIds.length > 0) {
    if (fieldId === null || fieldId === undefined || !grant.fieldIds.includes(fieldId))
      return false
  }
  const perms = Object.hasOwn(FARM_ROLE_PERMISSIONS, grant.role)
    ? FARM_ROLE_PERMISSIONS[grant.role]
    : []
  return perms.includes('*') || perms.includes(permission)
}
