import { passSummary, periodFor } from './agronomy/holding-report'
import { coordinates } from './detection-workflow'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import Detection from '../Models/Detection'
import Farm from '../Models/Farm'
import Field from '../Models/Field'
import Mission from '../Models/Mission'
import TreatmentMap from '../Models/TreatmentMap'
import { FARM_ROLE_PERMISSIONS, hasFarmPermission, listDelegatedGrantsForEmail } from './team/access'

/**
 * The farmer's own holdings, as the dashboard shows them.
 *
 * Everything here is scoped by `farms.user_id`: a farmer sees their own
 * fields, their own flights and nothing else. The demonstration farm has no
 * owner, so it appears on no dashboard, which is what keeps the worked
 * example out of somebody's real numbers.
 */
export interface DashboardField {
  id: number
  name: string
  crop: string
  hectares: number
  status: string
  lastFlown: string
  detections: number
  treatedHectares: number
}

export interface DashboardFlight {
  field: string
  flownOn: string
  status: string
  detections: number
  hectares: number
}

export interface Dashboard {
  farm: { name: string, region: string, hectares: number, segment: string } | null
  fields: DashboardField[]
  flights: DashboardFlight[]
  totals: { fields: number, hectares: number, detections: number, treatedHectares: number, prescribedHectares: number, uniqueCoveredHectares: number | null, treatmentPeriod: ReturnType<typeof periodFor> | null }
}

const MAX_FLIGHTS_LIST = 200
const MAX_DETECTIONS_LIST = 250
const SQLITE_IN_CHUNK = 400

/** ISO day, the one date format every locale on this site reads the same way. */
function day(value: unknown): string {
  if (!value)
    return ''

  const date = new Date(String(value))
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10)
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

async function safely<T, F>(run: () => T, fallback: F): Promise<Awaited<T> | F> {
  try {
    return await run()
  }
  catch (error) {
    log.warn(`[dashboard] query fallback: ${error instanceof Error ? error.message : String(error)}`)
    return fallback
  }
}

function chunkIds(ids: number[], size = SQLITE_IN_CHUNK): number[][] {
  const chunks: number[][] = []
  for (let i = 0; i < ids.length; i += size)
    chunks.push(ids.slice(i, i + size))
  return chunks
}

/** All holdings owned by `userId`, ordered deterministically by ascending id. */
export async function farmIdsFor(userId: number): Promise<number[]> {
  if (!userId)
    return []

  const rows = await safely(
    () => Farm.where('user_id', userId).orderBy('id', 'asc').get(),
    [] as any[],
  )
  return rows
    .map(row => Number(row.id))
    .filter(id => Number.isSafeInteger(id) && id > 0)
}

/**
 * The primary holding a farmer manages (deterministic lowest `id`).
 *
 * For ID-addressed mutations (cancelling a flight, resolving a detection,
 * aborting/authorising a herding move), actions authorize against all
 * `farmIdsFor(userId)` so farmers with multiple holdings are never locked out.
 */
/** All holdings owned by `userId` with display metadata, ordered deterministically. */
export async function farmsFor(userId: number): Promise<Array<{ id: number, name: string, region: string, hectares: number, segment: string }>> {
  if (!userId)
    return []

  const rows = await safely(
    () => Farm.where('user_id', userId).orderBy('id', 'asc').get(),
    [] as any[],
  )
  return rows
    .filter(row => Number.isSafeInteger(Number(row.id)) && Number(row.id) > 0)
    .map(row => ({
      id: Number(row.id),
      name: String(row.name ?? ''),
      region: String(row.region ?? ''),
      hectares: Number(row.hectares ?? 0),
      segment: String(row.segment ?? ''),
    }))
}

/** Extract an optional `?farm=<id>` selector from a request URL. */
export function requestedFarmIdFromUrl(rawUrl: string | undefined): number | null {
  if (!rawUrl)
    return null
  try {
    const parsed = new URL(rawUrl, 'https://openfarm.ing')
    const raw = parsed.searchParams.get('farm') ?? parsed.searchParams.get('farm_id')
    if (!raw)
      return null
    const id = Number(raw)
    return Number.isSafeInteger(id) && id > 0 ? id : null
  }
  catch {
    return null
  }
}

export async function farmFor(userId: number, requestedFarmId?: number | null): Promise<{ id: number, name: string } | null> {
  if (!userId)
    return null

  const owned = await farmsFor(userId)
  if (owned.length === 0)
    return null

  if (requestedFarmId !== undefined && requestedFarmId !== null) {
    if (!Number.isSafeInteger(requestedFarmId) || requestedFarmId <= 0)
      return null
    const match = owned.find(f => f.id === requestedFarmId)
    return match ? { id: match.id, name: match.name } : null
  }

  return { id: owned[0]!.id, name: owned[0]!.name }
}

export interface DelegatedGrantScope {
  role: string
  fieldIds: number[] | null
}

export interface AccessibleHolding {
  id: number
  name: string
  region: string
  hectares: number
  segment: string
  accessVia: 'owner' | 'delegated'
  role: string
  allowedFieldIds: number[] | null
  grants: DelegatedGrantScope[]
}

function roleGrantsScope(role: string, requiredScope: string): boolean {
  if (role === 'owner') return true
  if (!Object.hasOwn(FARM_ROLE_PERMISSIONS, role)) return false
  const perms = FARM_ROLE_PERMISSIONS[role as keyof typeof FARM_ROLE_PERMISSIONS]
  return perms.includes('*') || perms.includes(requiredScope)
}

/**
 * Resolves the permitted field IDs for a specific RBAC scope so combining a
 * holding-wide `night_watch` grant with a single-field `agronomist` grant never
 * widens `fields:read` or `detections:read` to the entire holding.
 *
 * Returns `null` for holding-wide access, a non-empty `number[]` for field-scoped
 * access, or `[]` when the actor lacks `requiredScope` altogether.
 */
export function allowedFieldIdsForScope(
  holding: Pick<AccessibleHolding, 'accessVia' | 'role' | 'allowedFieldIds' | 'grants'>,
  requiredScope: string,
): number[] | null {
  if (holding.accessVia === 'owner')
    return null
  const grantList = Array.isArray(holding.grants) && holding.grants.length > 0
    ? holding.grants
    : [{ role: holding.role, fieldIds: holding.allowedFieldIds }]
  const ids = new Set<number>()
  let matched = false
  for (const grant of grantList) {
    if (!roleGrantsScope(grant.role, requiredScope))
      continue
    matched = true
    if (grant.fieldIds === null)
      return null
    for (const fid of grant.fieldIds) {
      if (Number.isSafeInteger(fid) && fid > 0)
        ids.add(fid)
    }
  }
  return matched ? [...ids] : []
}

/**
 * Evaluates holding permissions per individual grant so combining a farm-wide
 * low-privilege grant (`contractor`) with a single-field high-privilege grant
 * (`co_manager` on field 5) can never escalate to farm-wide `co_manager`.
 */
export function hasHoldingScopePermission(
  holding: Pick<AccessibleHolding, 'accessVia' | 'role' | 'allowedFieldIds' | 'grants'>,
  requiredScope: string,
  fieldId?: number | null,
): boolean {
  if (holding.accessVia === 'owner') return true
  const grantList = Array.isArray(holding.grants) && holding.grants.length > 0
    ? holding.grants
    : [{ role: holding.role, fieldIds: holding.allowedFieldIds }]

  for (const grant of grantList) {
    if (!roleGrantsScope(grant.role, requiredScope)) continue
    if (fieldId === undefined || fieldId === null) {
      // Holding-wide operation requires a holding-wide grant (`fieldIds === null`)
      if (grant.fieldIds === null) return true
    }
    else {
      if (grant.fieldIds === null || grant.fieldIds.includes(fieldId)) return true
    }
  }
  return false
}

/**
 * Merges holdings directly owned by `userId` with active, non-expired
 * delegated farm team grants matching a verified `email`.
 */
export async function accessibleFarmsFor(
  userId: number,
  email?: string | null,
  emailVerified = false,
): Promise<AccessibleHolding[]> {
  const owned = await farmsFor(userId)
  const seen = new Set<number>(owned.map(f => f.id))
  const out: AccessibleHolding[] = owned.map(f => ({
    ...f,
    accessVia: 'owner',
    role: 'owner',
    allowedFieldIds: null,
    grants: [{ role: 'owner', fieldIds: null }],
  }))

  if (!email || !emailVerified)
    return out

  const grants = listDelegatedGrantsForEmail(email)
  const delegatedIds = [...new Set(grants.map(g => g.farmId).filter(id => !seen.has(id)))]
  if (delegatedIds.length === 0)
    return out

  const delegatedRows = await safely(
    () => Farm.whereIn('id', delegatedIds).orderBy('id', 'asc').get(),
    [] as any[],
  )
  const roleRank: Record<string, number> = { owner: 5, co_manager: 4, agronomist: 3, night_watch: 2, contractor: 1 }
  const grantsByFarm = new Map<number, DelegatedGrantScope[]>()
  for (const grant of grants) {
    const list = grantsByFarm.get(grant.farmId) ?? []
    list.push({
      role: grant.role,
      fieldIds: grant.fieldIds ? [...grant.fieldIds] : null,
    })
    grantsByFarm.set(grant.farmId, list)
  }
  for (const row of delegatedRows) {
    const fid = Number(row.id)
    const farmGrants = grantsByFarm.get(fid)
    if (!farmGrants || farmGrants.length === 0)
      continue
    // Display the highest holding-wide role (or highest field-scoped role if none is holding-wide)
    const wideGrants = farmGrants.filter(g => g.fieldIds === null)
    const displaySource = wideGrants.length > 0 ? wideGrants : farmGrants
    const displayRole = displaySource.reduce((best, g) => ((roleRank[g.role] ?? 0) > (roleRank[best] ?? 0) ? g.role : best), displaySource[0]!.role)
    // Compute field scope strictly from grants that confer `fields:read` so a holding-wide `night_watch` grant never widens a field-scoped agronomist grant.
    const fieldReadGrants = farmGrants.filter(g => roleGrantsScope(g.role, 'fields:read'))
    const allowedFieldIds = fieldReadGrants.some(g => g.fieldIds === null)
      ? null
      : [...new Set(fieldReadGrants.flatMap(g => g.fieldIds ?? []))]
    out.push({
      id: fid,
      name: String(row.name ?? ''),
      region: String(row.region ?? ''),
      hectares: Number(row.hectares ?? 0),
      segment: String(row.segment ?? ''),
      accessVia: 'delegated',
      role: displayRole,
      allowedFieldIds,
      grants: farmGrants,
    })
  }
  return out
}

export async function accessibleFarmFor(
  userId: number,
  email?: string | null,
  emailVerified = false,
  requestedFarmId?: number | null,
): Promise<AccessibleHolding | null> {
  if (!userId)
    return null
  const list = await accessibleFarmsFor(userId, email, emailVerified)
  if (list.length === 0)
    return null
  if (requestedFarmId !== undefined && requestedFarmId !== null) {
    if (!Number.isSafeInteger(requestedFarmId) || requestedFarmId <= 0)
      return null
    return list.find(f => f.id === requestedFarmId) ?? null
  }
  return list[0] ?? null
}

export async function evaluateFarmRoleAccess(
  userId: number,
  email: string | null | undefined,
  farmId: number,
  permission: string,
  fieldId?: number | null,
  emailVerified = false,
): Promise<{ allowed: boolean, role: string | null, via: 'owner' | 'delegated' | 'denied' }> {
  const ownedIds = await farmIdsFor(userId)
  if (ownedIds.includes(farmId))
    return { allowed: true, role: 'owner', via: 'owner' }

  if (!email || !emailVerified)
    return { allowed: false, role: null, via: 'denied' }

  const grants = listDelegatedGrantsForEmail(email).filter(g => g.farmId === farmId)
  for (const grant of grants) {
    if (hasFarmPermission(grant, permission, fieldId))
      return { allowed: true, role: grant.role, via: 'delegated' }
  }
  return { allowed: false, role: null, via: 'denied' }
}

/** The holding's parcels, for the pages that let a farmer scope work to one. */
export async function fieldsFor(
  farmId: number,
  allowedFieldIds?: number[] | null,
): Promise<{ id: number, name: string, crop: string, hectares: number }[]> {
  const scopeIds = Array.isArray(allowedFieldIds) && allowedFieldIds.length > 0
    ? allowedFieldIds.filter(id => Number.isSafeInteger(id) && id > 0)
    : null
  const rows = await safely(
    () => (scopeIds
      ? Field.where('farm_id', farmId).whereIn('id', scopeIds).orderBy('name').orderBy('id').get()
      : Field.where('farm_id', farmId).orderBy('name').orderBy('id').get()),
    [],
  )

  return rows.map(row => ({
    id: Number(row.id),
    name: String(row.name ?? ''),
    crop: String(row.crop ?? ''),
    hectares: Number(row.hectares ?? 0),
  }))
}

/**
 * Flights, newest first (capped to prevent unbounded memory loads), with the
 * field they cover and per-mission detection count.
 */
export async function flightsFor(
  farmId: number,
  limit = MAX_FLIGHTS_LIST,
  allowedFieldIds?: number[] | null,
): Promise<{ id: number, field: string, purpose: string, status: string, flownOn: string, hectares: number, detections: number }[]> {
  const scopeIds = Array.isArray(allowedFieldIds) && allowedFieldIds.length > 0
    ? allowedFieldIds.filter(id => Number.isSafeInteger(id) && id > 0)
    : null
  const rows = await safely(
    () => (scopeIds
      ? Mission.where('farm_id', farmId).whereIn('field_id', scopeIds).orderByDesc('id').limit(limit).get()
      : Mission.where('farm_id', farmId).orderByDesc('id').limit(limit).get()),
    [],
  )
  const fields = await safely(
    () => (scopeIds
      ? Field.where('farm_id', farmId).whereIn('id', scopeIds).get()
      : Field.where('farm_id', farmId).get()),
    [],
  )
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))

  const missionIds = rows.map(row => Number(row.id)).filter(id => Number.isSafeInteger(id) && id > 0)
  const found = new Map<number, number>()

  for (const chunk of chunkIds(missionIds)) {
    const counts = await safely(
      async () => {
        if (typeof (db as any).unsafe === 'function') {
          const placeholders = chunk.map(() => '?').join(', ')
          const res = await (db as any).unsafe(
            `SELECT mission_id, COUNT(*) AS total FROM detections WHERE mission_id IN (${placeholders}) GROUP BY mission_id`,
            chunk,
          ).execute()
          return Array.isArray(res) ? res : (res?.rows ?? [])
        }
        return await db.selectFrom('detections')
          .select(['mission_id'])
          .where('mission_id', 'in', chunk)
          .execute()
      },
      [] as { mission_id?: unknown, total?: unknown }[],
    )
    for (const row of counts) {
      const id = Number(row.mission_id)
      const inc = row.total !== undefined ? Number(row.total) : 1
      if (Number.isFinite(inc) && inc > 0)
        found.set(id, (found.get(id) ?? 0) + inc)
    }
  }

  return rows.map(row => ({
    id: Number(row.id),
    field: names.get(Number(row.field_id)) ?? '',
    purpose: String(row.purpose ?? ''),
    status: String(row.status ?? ''),
    flownOn: day(row.flown_at),
    hectares: Number(row.hectares_covered ?? 0),
    detections: found.get(Number(row.id)) ?? 0,
  }))
}

/**
 * Recent findings across the holding's flights, newest first and bounded.
 */
export async function detectionsFor(
  farmId: number,
  limit = MAX_DETECTIONS_LIST,
  allowedFieldIds?: number[] | null,
): Promise<{ id: number, fieldId: number, coordinates: [number, number] | null, kind: string, label: string, severity: string, status: string, field: string, foundOn: string }[]> {
  const scopeIds = Array.isArray(allowedFieldIds) && allowedFieldIds.length > 0
    ? allowedFieldIds.filter(id => Number.isSafeInteger(id) && id > 0)
    : null
  const fields = await safely(
    () => (scopeIds
      ? Field.where('farm_id', farmId).whereIn('id', scopeIds).get()
      : Field.where('farm_id', farmId).get()),
    [],
  )
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))

  const rows = await safely(
    () => {
      let query = db.selectFrom('detections')
        .innerJoin('missions', 'missions.id', '=', 'detections.mission_id')
        .select([
          'detections.id as id',
          'detections.kind as kind',
          'detections.latitude as latitude',
          'detections.longitude as longitude',
          'detections.label as label',
          'detections.severity as severity',
          'detections.status as status',
          'detections.field_id as field_id',
          'missions.flown_at as flown_at',
        ])
        .where('missions.farm_id', '=', farmId)
      if (scopeIds)
        query = query.where('detections.field_id', 'in', scopeIds)
      return query
        .orderBy('detections.id', 'desc')
        .limit(limit)
        .execute()
    },
    [] as Record<string, unknown>[],
  )

  return rows.map(row => ({
    id: Number(row.id),
    coordinates: coordinates(row.latitude, row.longitude),
    fieldId: Number(row.field_id),
    kind: String(row.kind ?? ''),
    label: String(row.label ?? ''),
    severity: String(row.severity ?? ''),
    status: String(row.status ?? ''),
    field: names.get(Number(row.field_id)) ?? '',
    foundOn: day(row.flown_at),
  }))
}

export async function dashboardFor(
  userId: number,
  requestedFarmId?: number | null,
  access?: { email?: string | null, emailVerified?: boolean },
): Promise<Dashboard> {
  const empty: Dashboard = {
    farm: null,
    fields: [],
    flights: [],
    totals: { fields: 0, hectares: 0, detections: 0, treatedHectares: 0, prescribedHectares: 0, uniqueCoveredHectares: null, treatmentPeriod: null },
  }

  if (!userId)
    return empty

  let farm: AccessibleHolding | { id: number | string, name?: unknown, region?: unknown, hectares?: unknown, segment?: unknown, accessVia?: 'owner' | 'delegated', role?: string, allowedFieldIds?: number[] | null, grants?: DelegatedGrantScope[] } | null = null
  if (access?.email && access.emailVerified) {
    const accessible = await accessibleFarmFor(userId, access.email, true, requestedFarmId)
    if (accessible)
      farm = accessible
  }
  if (!farm) {
    const ownedFarms = await safely(() => Farm.where('user_id', userId).orderBy('id', 'asc').get(), [] as any[])
    const picked = requestedFarmId && Number.isSafeInteger(requestedFarmId) && requestedFarmId > 0
      ? (ownedFarms.find(row => Number(row.id) === requestedFarmId) ?? ownedFarms[0] ?? null)
      : (ownedFarms[0] ?? null)
    if (picked) {
      farm = {
        ...picked,
        accessVia: 'owner',
        role: 'owner',
        allowedFieldIds: null,
        grants: [{ role: 'owner', fieldIds: null }],
      }
    }
  }
  if (!farm?.id)
    return empty

  const farmId = Number(farm.id)
  const accessHolder: Pick<AccessibleHolding, 'accessVia' | 'role' | 'allowedFieldIds' | 'grants'> = {
    accessVia: farm.accessVia ?? 'owner',
    role: farm.role ?? 'owner',
    allowedFieldIds: farm.allowedFieldIds ?? null,
    grants: farm.grants ?? [{ role: farm.role ?? 'owner', fieldIds: farm.allowedFieldIds ?? null }],
  }
  const fieldsScope = allowedFieldIdsForScope(accessHolder, 'fields:read')
  const flightsScope = allowedFieldIdsForScope(accessHolder, 'flights:read')
  const detectionsScope = allowedFieldIdsForScope(accessHolder, 'detections:read')

  const scopeIds = fieldsScope && fieldsScope.length > 0 ? fieldsScope : null
  const scopeSet = fieldsScope === null ? null : new Set(fieldsScope)

  const fieldRows = fieldsScope !== null && fieldsScope.length === 0
    ? []
    : await safely(
        () => (scopeIds
          ? Field.where('farm_id', farmId).whereIn('id', scopeIds).orderBy('name').orderBy('id').get()
          : Field.where('farm_id', farmId).orderBy('name').orderBy('id').get()),
        [],
      )
  // Order by id desc so newly scheduled flights (with NULL flown_at) appear
  // at the top alongside recently flown missions rather than being pushed off.
  const recentMissions = flightsScope !== null && flightsScope.length === 0
    ? []
    : await safely(
        () => (flightsScope
          ? Mission.where('farm_id', farmId).whereIn('field_id', flightsScope).orderByDesc('id').limit(8).get()
          : Mission.where('farm_id', farmId).orderByDesc('id').limit(8).get()),
        [],
      )

  // Aggregate MAX(flown_at) per field in SQL (`GROUP BY`) instead of loading every completed mission into JS memory.
  const completedSummary = flightsScope !== null && flightsScope.length === 0
    ? []
    : await safely(
        async () => {
          if (typeof (db as any).unsafe === 'function') {
            const res = await (db as any).unsafe(
              `SELECT field_id, MAX(flown_at) AS last_flown
               FROM missions
               WHERE farm_id = ? AND status = 'complete'
               GROUP BY field_id`,
              [farmId],
            ).execute()
            return Array.isArray(res) ? res : (res?.rows ?? [])
          }
          return await db.selectFrom('missions')
            .select(['field_id', 'flown_at'])
            .where('farm_id', '=', farmId)
            .where('status', '=', 'complete')
            .orderBy('flown_at', 'desc')
            .execute()
        },
        [] as { field_id?: unknown, last_flown?: unknown, flown_at?: unknown }[],
      )

  // Aggregate detection counts in SQL (`GROUP BY`) instead of loading every detection row into JS memory.
  const detectionSummary = detectionsScope !== null && detectionsScope.length === 0
    ? []
    : await safely(
    async () => {
      if (typeof (db as any).unsafe === 'function') {
        const res = await (db as any).unsafe(
          `SELECT detections.field_id AS field_id, detections.mission_id AS mission_id, COUNT(*) AS total
           FROM detections
           INNER JOIN missions ON missions.id = detections.mission_id
           WHERE missions.farm_id = ?
           GROUP BY detections.field_id, detections.mission_id`,
          [farmId],
        ).execute()
        return Array.isArray(res) ? res : (res?.rows ?? [])
      }
      return await db.selectFrom('detections')
        .innerJoin('missions', 'missions.id', '=', 'detections.mission_id')
        .select(['detections.field_id as field_id', 'detections.mission_id as mission_id'])
        .where('missions.farm_id', '=', farmId)
        .execute()
    },
    [] as { field_id?: unknown, mission_id?: unknown, total?: unknown }[],
  )

  const period = periodFor(new Date())
  const mapSummary = await safely(async () => {
    const result = await (db as any).unsafe(`SELECT t.field_id, t.status, t.treated_hectares, a.evidence
      FROM treatment_maps t JOIN missions m ON m.id = t.mission_id AND m.field_id = t.field_id
      LEFT JOIN confirmed_applications a ON a.treatment_map_id = t.id AND a.farm_id = m.farm_id AND a.field_id = m.field_id
      WHERE m.farm_id = ? AND ((t.status = 'ready' AND a.id IS NULL)
      OR (a.applied_at >= ? AND a.applied_at <= ?))`, [farmId, period.from, period.until]).execute()
    const rows = Array.isArray(result) ? result : result.rows
    const passes = []
    let prescribed = 0
    for (const row of rows) {
      const fieldId = Number(row.field_id)
      if (scopeSet && !scopeSet.has(fieldId)) continue
      if (row.evidence) {
        try {
          const parsed = typeof row.evidence === 'string' ? JSON.parse(row.evidence) : row.evidence
          const ha = Number(parsed?.treatedHectares)
          if (Number.isFinite(ha) && ha >= 0)
            passes.push({ fieldId, hectares: ha, nitrogenKg: null })
        }
        catch {}
      }
      else {
        const ha = Number(row.treated_hectares)
        if (Number.isFinite(ha) && ha >= 0)
          prescribed += ha
      }
    }
    return { ...passSummary(passes, new Map(fieldRows.map(f => [Number(f.id), Number(f.hectares)]))), prescribed }
  }, null)

  const detectionsByField = new Map<number, number>()
  const detectionsByMission = new Map<number, number>()
  let totalDetectionsCount = 0
  for (const row of detectionSummary) {
    const fieldId = Number(row.field_id)
    if (scopeSet && !scopeSet.has(fieldId))
      continue
    const missionId = Number(row.mission_id)
    const inc = row.total !== undefined ? Number(row.total) : 1
    if (!Number.isFinite(inc) || inc <= 0)
      continue
    totalDetectionsCount += inc
    detectionsByField.set(fieldId, (detectionsByField.get(fieldId) ?? 0) + inc)
    detectionsByMission.set(missionId, (detectionsByMission.get(missionId) ?? 0) + inc)
  }

  const treatedByField = mapSummary?.byField ?? new Map<number, number>()

  const lastFlownByField = new Map<number, string>()
  for (const mission of completedSummary) {
    const fieldId = Number(mission.field_id)
    if (scopeSet && !scopeSet.has(fieldId))
      continue
    const flown = day(mission.last_flown ?? mission.flown_at)
    if (!flown)
      continue
    const prev = lastFlownByField.get(fieldId) ?? ''
    if (!prev || flown > prev)
      lastFlownByField.set(fieldId, flown)
  }

  const fieldNames = new Map<number, string>()
  const fields: DashboardField[] = fieldRows.map((row) => {
    const id = Number(row.id)
    fieldNames.set(id, String(row.name ?? ''))

    return {
      id,
      name: String(row.name ?? ''),
      crop: String(row.crop ?? ''),
      hectares: Number(row.hectares ?? 0),
      status: String(row.status ?? ''),
      lastFlown: lastFlownByField.get(id) ?? '',
      detections: detectionsByField.get(id) ?? 0,
      treatedHectares: treatedByField.get(id) ?? 0,
    }
  })

  const flights: DashboardFlight[] = recentMissions.map(row => ({
    field: fieldNames.get(Number(row.field_id)) ?? '',
    flownOn: day(row.flown_at),
    status: String(row.status ?? ''),
    detections: detectionsByMission.get(Number(row.id)) ?? 0,
    hectares: Number(row.hectares_covered ?? 0),
  }))

  // Keep Detection & TreatmentMap imports used by ORM metadata registration if needed
  void Detection
  void TreatmentMap

  return {
    farm: {
      name: String(farm.name ?? ''),
      region: String(farm.region ?? ''),
      hectares: Number(farm.hectares ?? 0),
      segment: String(farm.segment ?? ''),
    },
    fields,
    flights,
    totals: {
      fields: fields.length,
      hectares: round(fields.reduce((sum, field) => sum + field.hectares, 0)),
      detections: totalDetectionsCount,
      treatedHectares: round(mapSummary?.applied ?? 0),
      prescribedHectares: round(mapSummary?.prescribed ?? 0),
      uniqueCoveredHectares: mapSummary?.unique == null ? null : round(mapSummary.unique),
      treatmentPeriod: mapSummary ? period : null,
    },
  }
}
