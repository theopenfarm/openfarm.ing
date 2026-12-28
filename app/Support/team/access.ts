import { randomBytes } from 'node:crypto'
import { opsKvDelete, opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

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
 *
 * `lone_worker:self` is the safety timer for one's own shift. Whoever works on
 * the holding has it, also through a grant for some of its fields only.
 *
 * `profile:write` is for the farm's public page: what it says to everybody is
 * for whoever runs the farm, not for a contractor or an adviser.
 *
 * `fleet:ticket` is for reporting the outcome of a work ticket issued to one's
 * own address. Dispatching tickets and settling a review need `fleet:write`.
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
    'fleet:write',
    'fleet:ticket',
    'calendar:read',
    'sustainability:read',
    'webhooks:manage',
    'profile:write',
    'lone_worker:self',
  ],
  agronomist: [
    'fmis:read',
    'fields:read',
    'detections:read',
    'detections:write',
    'prescriptions:read',
    'sustainability:read',
    'lone_worker:self',
  ],
  contractor: [
    'fmis:read',
    'fields:read',
    'flights:read',
    'detections:read',
    'prescriptions:read',
    'fleet:read',
    'fleet:ticket',
    'lone_worker:self',
  ],
  night_watch: ['security:read', 'security:respond', 'emergency:halt', 'lone_worker:self'],
}

const NS_TEAM = 'team:grants'
const NS_TEAM_EMAIL_INDEX = 'team:email_index'
const MAX_ACTIVE_GRANTS_PER_FARM = 50
const MAX_FIELDS_PER_GRANT = 100
export const MAX_GRANT_DAYS = 365

export function isGrantExpired(expiresAt: string | null | undefined, nowMs: number): boolean {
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
  // Also when there is none, or everybody without a grant pays for this scan on every request.
  opsKvSet(NS_TEAM_EMAIL_INDEX, clean, [...discoveredFarmIds])
  return out
}

function sameFields(a: number[] | null, b: number[] | null): boolean {
  return (a?.length ?? 0) === (b?.length ?? 0) && (b ?? []).every(id => a?.includes(id))
}

/** The same access given twice: one person, one role, the same fields. */
function sameAccess(a: FarmTeamMemberGrant, b: Pick<FarmTeamMemberGrant, 'email' | 'role' | 'fieldIds'>): boolean {
  return a.email === b.email && a.role === b.role && sameFields(a.fieldIds, b.fieldIds)
}

/**
 * Give someone a role on a holding. Without `fieldIds` it covers the whole
 * holding, and without `validDays` (or with 0) it has no end date, so a value
 * that cannot be read is refused, never taken as either. Granting access the
 * person already has renews that grant instead of adding a second one.
 */
export function grantFarmTeamAccess(input: {
  farmId: number
  email: string
  displayName: string
  role: FarmTeamRole
  fieldIds?: number[] | null
  validDays?: number
  invitedByUserId: number
  now?: Date
}): { ok: true, grant: FarmTeamMemberGrant, renewed: boolean } | { ok: false, error: string } {
  const email = input.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: 'Valid email address is required.' }

  if (!Object.prototype.hasOwnProperty.call(FARM_ROLE_PERMISSIONS, input.role))
    return { ok: false, error: 'Invalid team role.' }

  if (input.role === 'owner')
    return { ok: false, error: 'Owner role cannot be delegated via team access grants.' }

  if (input.fieldIds && (input.fieldIds.length === 0 || input.fieldIds.length > MAX_FIELDS_PER_GRANT || !input.fieldIds.every(id => Number.isSafeInteger(id) && id > 0)))
    return { ok: false, error: `Name 1 to ${MAX_FIELDS_PER_GRANT} fields by id, or leave them out for the whole holding.` }

  const validDays = input.validDays ?? 0
  if (!Number.isInteger(validDays) || validDays < 0 || validDays > MAX_GRANT_DAYS)
    return { ok: false, error: `Access lasts a whole number of days from 1 to ${MAX_GRANT_DAYS}, or 0 for no end date.` }

  const now = input.now ?? new Date()
  const nowMs = now.getTime()
  const fieldIds = input.fieldIds ? [...new Set(input.fieldIds)] : null
  const expiresAt = validDays > 0 ? new Date(nowMs + validDays * 86_400_000).toISOString() : null
  const displayName = input.displayName.trim().slice(0, 120) || email.split('@')[0] || 'Member'

  return opsKvTransaction(() => {
    const list = loadGrants(input.farmId)
    const held = list.find(g => !g.revokedAt && !isGrantExpired(g.expiresAt, nowMs) && sameAccess(g, { email, role: input.role, fieldIds }))
    if (held) {
      held.expiresAt = expiresAt
      held.displayName = displayName
      saveGrants(input.farmId, list)
      return { ok: true as const, grant: held, renewed: true }
    }

    // Exclude expired grants from the 50-grant cap so short-lived seasonal invitations don't permanently exhaust slots.
    const activeCount = list.filter(g => !g.revokedAt && !isGrantExpired(g.expiresAt, nowMs)).length
    if (activeCount >= MAX_ACTIVE_GRANTS_PER_FARM)
      return { ok: false as const, error: `Maximum of ${MAX_ACTIVE_GRANTS_PER_FARM} active team grants per holding reached.` }

    const grant: FarmTeamMemberGrant = {
      id: `mbr_${randomBytes(6).toString('hex')}`,
      farmId: input.farmId,
      email,
      displayName,
      role: input.role,
      fieldIds,
      expiresAt,
      invitedByUserId: input.invitedByUserId,
      createdAt: now.toISOString(),
      revokedAt: null,
    }

    list.unshift(grant)
    saveGrants(input.farmId, list)
    indexEmailFarm(email, input.farmId)
    return { ok: true as const, grant, renewed: false }
  })
}

/**
 * End a grant, and any duplicate of it: the access itself must be gone. With
 * `everything`, end all of that person's grants on the holding. Answers false
 * when the grant is unknown or already revoked.
 */
export function revokeFarmTeamAccess(farmId: number, grantId: string, options: { everything?: boolean } = {}): boolean {
  return opsKvTransaction(() => {
    const list = loadGrants(farmId)
    const grant = list.find(g => g.id === grantId)
    if (!grant || grant.revokedAt)
      return false
    const revokedAt = new Date().toISOString()
    for (const other of list) {
      if (!other.revokedAt && (options.everything ? other.email === grant.email : sameAccess(other, grant)))
        other.revokedAt = revokedAt
    }
    saveGrants(farmId, list)
    return true
  })
}

/** How long an ended grant stays on the team page and in the export. */
export const ENDED_GRANT_DAYS = 365

/** Drop the grants that ended over a year ago, with the names and addresses in them. Run daily. */
export function pruneEndedGrants(nowMs = Date.now()): number {
  const before = nowMs - ENDED_GRANT_DAYS * 86_400_000
  const old = (grant: FarmTeamMemberGrant) => Date.parse(grant.revokedAt ?? grant.expiresAt ?? '') < before
  let pruned = 0
  for (const row of opsKvList<FarmTeamMemberGrant[]>(NS_TEAM, nowMs)) {
    if (!Array.isArray(row.value) || !row.value.some(old))
      continue
    pruned += opsKvTransaction(() => {
      const list = loadGrants(Number(row.key))
      const kept = list.filter(grant => !old(grant))
      saveGrants(Number(row.key), kept)
      for (const email of new Set(list.map(grant => grant.email))) {
        if (kept.some(grant => grant.email === email))
          continue
        const farms = (opsKvGet<number[]>(NS_TEAM_EMAIL_INDEX, email) ?? []).filter(id => id !== Number(row.key))
        if (farms.length > 0)
          opsKvSet(NS_TEAM_EMAIL_INDEX, email, farms)
        else
          opsKvDelete(NS_TEAM_EMAIL_INDEX, email)
      }
      return list.length - kept.length
    })
  }
  return pruned
}

const INVITATION_INTERVAL_MS = 86_400_000

/**
 * Whether a new grant is announced by email. One person hears from a holding
 * once a day at most, so granting and revoking in turn cannot fill an inbox.
 */
export function announcesGrant(farmId: number, grant: FarmTeamMemberGrant): boolean {
  const since = Date.parse(grant.createdAt) - INVITATION_INTERVAL_MS
  return !loadGrants(farmId).some(other => other.id !== grant.id && other.email === grant.email && Date.parse(other.createdAt) > since)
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
