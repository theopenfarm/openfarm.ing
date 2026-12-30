import { log } from '@stacksjs/logging'
import { isNitrogenEvidence } from './agronomy/applications'
import { passSummary, periodFor } from './agronomy/holding-report'
import { coordinates } from './detection-workflow'
import { db, sql } from '@stacksjs/database'
import Farm from '../Models/Farm'
import Field from '../Models/Field'
import { FARM_ROLE_PERMISSIONS, hasFarmPermission, listDelegatedGrantsForEmail } from './team/access'
import type { DetectionFilter } from './detection-list'
import type { QueryFallback } from './query-fallback'
import { isoDay, queryFallback } from './query-fallback'
import { DEMO_FARM } from './content/demo-field'
import { isStaff, noteStaffView, STAFF_PERMISSIONS, STAFF_ROLE } from './staff-access'

const safely = queryFallback('dashboard')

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
  id: number
  field: string
  flownOn: string
  /** The day or window the farmer asked for; empty when none was given. */
  plannedFrom: string
  plannedUntil: string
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
/** Rows per query when a reader needs every row, such as a data export. */
const EXPORT_PAGE = 500

/** A detection in one of these states needs no more work. */
export const RESOLVED_DETECTION_STATES: Array<'treated' | 'dismissed'> = ['treated', 'dismissed']

export interface DashboardFlightRow { id: number, fieldId: number, field: string, purpose: string, status: string, flownOn: string, plannedFrom: string, plannedUntil: string, hectares: number, detections: number }
export interface DashboardDetectionRow { id: number, fieldId: number, /** The flight that found it; null when a person added it. */ missionId: number | null, coordinates: [number, number] | null, kind: string, label: string, severity: string, status: string, field: string, foundOn: string, /** Added by a person, not by a flight. */ byHand: boolean, /** From 0 to 1; null when the finding came without one. */ confidence: number | null }

export interface FlightListOptions {
  /** `scheduled` for flights still to fly, `flown` for those that took off, `not_flown` for the rest. */
  status?: 'scheduled' | 'flown' | 'not_flown'
  /** Only flights older than this id: the next page after a page ending at it. */
  beforeId?: number
}

export interface DetectionListOptions {
  /** Throw when the findings cannot be read, instead of answering with none. */
  strict?: boolean
  /** `open` for detections that still need work, `resolved` for treated or dismissed ones. */
  state?: 'open' | 'resolved'
  /** Only detections older than this id: the next page after a page ending at it. */
  beforeId?: number
  /** High severity first, then newest; page with `offset` rather than `beforeId`. */
  worstFirst?: boolean
  offset?: number
  filter?: DetectionFilter
}

/**
 * A team member's field scope: null for the whole holding, otherwise the
 * fields they may see. An empty list means no field at all, never "every
 * field": a grant without `fields:read` must not widen to the holding.
 */
export function fieldScope(allowedFieldIds?: number[] | null): number[] | null {
  return Array.isArray(allowedFieldIds)
    ? allowedFieldIds.filter(id => Number.isSafeInteger(id) && id > 0)
    : null
}

/** ISO day, the one date format every locale on this site reads the same way. */
function round(value: number): number {
  return Math.round(value * 100) / 100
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

/** A positive whole number from the page's query string, or undefined. */
function positiveParam(rawUrl: string | undefined, name: string): number | undefined {
  if (!rawUrl)
    return undefined
  try {
    const value = Number(new URL(rawUrl, 'https://openfarm.ing').searchParams.get(name) ?? '')
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  }
  catch {
    return undefined
  }
}

/** `?before=` on a paged list: show the rows older than this id. */
export function beforeIdFromUrl(rawUrl: string | undefined, name = 'before'): number | undefined {
  return positiveParam(rawUrl, name)
}

/** `?page=` on a list paged by position, counted from 1. */
export function pageFromUrl(rawUrl: string | undefined, name = 'page'): number {
  return positiveParam(rawUrl, name) ?? 1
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
  accessVia: 'owner' | 'delegated' | 'staff'
  role: string
  allowedFieldIds: number[] | null
  grants: DelegatedGrantScope[]
}

function roleGrantsScope(role: string, requiredScope: string): boolean {
  if (role === 'owner') return true
  if (role === STAFF_ROLE) return STAFF_PERMISSIONS.includes(requiredScope)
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
 * The fields a viewer may see under `requiredScope`, ready for the list
 * queries: null for the whole holding, an empty list for none.
 */
export function scopedFieldIds(
  holding: Pick<AccessibleHolding, 'accessVia' | 'role' | 'allowedFieldIds' | 'grants'> | null | undefined,
  requiredScope: string,
): number[] | null {
  return holding ? fieldScope(allowedFieldIdsForScope(holding, requiredScope)) : []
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
 * delegated farm team grants matching a verified `email`. Staff also get every
 * other holding, to read only.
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
  const delegatedRows = delegatedIds.length === 0
    ? []
    : await safely(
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
    seen.add(fid)
  }

  if (await isStaff(userId)) {
    const rows = await safely(() => Farm.orderBy('id', 'asc').get(), [] as any[])
    for (const row of rows) {
      const id = Number(row.id)
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id))
        continue
      out.push({
        id,
        name: String(row.name ?? ''),
        region: String(row.region ?? ''),
        hectares: Number(row.hectares ?? 0),
        segment: String(row.segment ?? ''),
        accessVia: 'staff',
        role: STAFF_ROLE,
        allowedFieldIds: null,
        grants: [{ role: STAFF_ROLE, fieldIds: null }],
      })
    }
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
  // An id that is no holding's, such as 0, finds none rather than the first.
  // When staff open the console without naming a holding, start on a full
  // operational holding rather than the single-field public field-report demo.
  const defaultHolding = list[0]?.accessVia === 'staff'
    ? (list.find(f => f.name !== DEMO_FARM.name) ?? list[0] ?? null)
    : (list[0] ?? null)
  const chosen = requestedFarmId === undefined || requestedFarmId === null
    ? defaultHolding
    : list.find(f => f.id === requestedFarmId) ?? null
  if (chosen?.accessVia === 'staff')
    noteStaffView(chosen.id, userId)
  return chosen
}

/** The menu pages this farm has something on: herds to move, trees people can adopt. */
export async function pagesInUse(farmId: number): Promise<Set<string>> {
  const has = async (table: 'herds' | 'tree_offerings'): Promise<boolean> =>
    Boolean(await safely(() => db.selectFrom(table).select(['id']).where('farm_id', '=', farmId).where('status', '!=', 'archived').limit(1).executeTakeFirst(), null))
  const [herding, trees] = await Promise.all([has('herds'), has('tree_offerings')])
  return new Set([...(herding ? ['herding'] : []), ...(trees ? ['trees'] : [])])
}

export interface ScopeActor { id: unknown, email?: string | null, emailVerified?: boolean | null }

/**
 * Every holding where this person holds `scopes` (any of them) holding-wide:
 * their own, plus those a verified team grant covers. Actions use it so the
 * role matrix in `team/access.ts` is what decides, not ownership alone.
 */
export async function farmIdsWithScope(actor: ScopeActor, ...scopes: string[]): Promise<number[]> {
  const userId = Number(actor.id)
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return []
  const holdings = await accessibleFarmsFor(userId, actor.email ?? null, Boolean(actor.emailVerified))
  return holdings.filter(h => scopes.some(scope => hasHoldingScopePermission(h, scope))).map(h => h.id)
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
): Promise<{ id: number, name: string, crop: string, hectares: number, status: FieldStatus, /** Whether its position is on record. */ positioned: boolean }[]> {
  const scopeIds = fieldScope(allowedFieldIds)
  if (scopeIds?.length === 0)
    return []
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
    // The fields console shows it and preselects it in each parcel's edit
    // form; without it every parcel's form offered "active", so saving a
    // fallow or archived parcel quietly reactivated it.
    status: fieldStatus(row.status),
    positioned: row.latitude != null && row.longitude != null,
  }))
}

export type FieldStatus = 'active' | 'fallow' | 'archived'

/** A stored field status; anything unrecognised reads as active, the column's default. */
export function fieldStatus(value: unknown): FieldStatus {
  return value === 'fallow' || value === 'archived' ? value : 'active'
}

/** A flight that took off: a cancelled one never did, and one that failed did only if it has a flight time. */
export const FLOWN = `(status IN ('flying', 'processing', 'complete') OR (status = 'failed' AND flown_at IS NOT NULL))`

/** When a flight took place, or for one that has not, when it was entered. */
export const HAPPENED = 'datetime(COALESCE(flown_at, created_at))'

/**
 * Flights, newest first (capped to prevent unbounded memory loads), with the
 * field they cover and per-mission detection count.
 */
export async function flightsFor(
  farmId: number,
  limit = MAX_FLIGHTS_LIST,
  allowedFieldIds?: number[] | null,
  options: FlightListOptions = {},
): Promise<DashboardFlightRow[]> {
  const scopeIds = fieldScope(allowedFieldIds)
  if (scopeIds?.length === 0)
    return []
  const rows = await safely(
    () => {
      let query = db.selectFrom('missions').selectAll().where('farm_id', '=', farmId)
      if (scopeIds)
        query = query.where('field_id', 'in', scopeIds)
      if (options.status === 'scheduled')
        query = query.where('status', '=', 'scheduled')
      else if (options.status === 'flown')
        query = query.whereRaw(FLOWN)
      else if (options.status === 'not_flown')
        query = query.where('status', '!=', 'scheduled').whereRaw(`NOT ${FLOWN}`)
      // A result reported late belongs to the day of its flight, not to the end of the list.
      if (options.status === 'flown') {
        if (options.beforeId !== undefined)
          query = query.whereRaw(`(${HAPPENED}, id) < (SELECT ${HAPPENED}, id FROM missions WHERE id = ${Number(options.beforeId)} AND farm_id = ${Number(farmId)})`)
        return query.orderByRaw(sql.raw(`${HAPPENED} DESC`)).orderBy('id', 'desc').limit(limit).execute()
      }
      if (options.beforeId !== undefined)
        query = query.where('id', '<', options.beforeId)
      return query.orderBy('id', 'desc').limit(limit).execute()
    },
    [] as Record<string, unknown>[],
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
      () => db.unsafe<{ mission_id: unknown, total: unknown }>(
        `SELECT mission_id, COUNT(*) AS total FROM detections WHERE mission_id IN (${chunk.map(() => '?').join(', ')}) GROUP BY mission_id`,
        chunk,
      ),
      [] as { mission_id: unknown, total: unknown }[],
    )
    for (const row of counts) {
      const total = Number(row.total)
      if (Number.isFinite(total) && total > 0)
        found.set(Number(row.mission_id), total)
    }
  }

  return rows.map(row => ({
    id: Number(row.id),
    fieldId: Number(row.field_id),
    field: names.get(Number(row.field_id)) ?? '',
    purpose: String(row.purpose ?? ''),
    status: String(row.status ?? ''),
    flownOn: isoDay(row.flown_at),
    plannedFrom: isoDay(row.planned_from),
    plannedUntil: isoDay(row.planned_until),
    hectares: Number(row.hectares_covered ?? 0),
    detections: found.get(Number(row.id)) ?? 0,
  }))
}

/** Counts over every flight on the holding, not the page a list shows. */
export interface FlightTotals {
  scheduled: number
  flown: number
  completed: number
  /** Hectares covered by completed flights, the figure billing is based on. */
  completedHectares: number
  /** Hectares and detections over every flight that took off. */
  flownHectares: number
  flownDetections: number
}

export async function flightTotals(farmId: number, allowedFieldIds?: number[] | null): Promise<FlightTotals> {
  const scopeIds = fieldScope(allowedFieldIds)
  if (scopeIds?.length === 0)
    return { scheduled: 0, flown: 0, completed: 0, completedHectares: 0, flownHectares: 0, flownDetections: 0 }
  const rows = await safely(
    () => db.unsafe<Record<string, unknown>>(
      `SELECT
        COALESCE(SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END), 0) AS scheduled,
        COALESCE(SUM(CASE WHEN ${FLOWN} THEN 1 ELSE 0 END), 0) AS flown,
        COALESCE(SUM(CASE WHEN status = 'complete' THEN 1 ELSE 0 END), 0) AS completed,
        COALESCE(SUM(CASE WHEN status = 'complete' THEN hectares_covered ELSE 0 END), 0) AS completed_hectares,
        COALESCE(SUM(CASE WHEN ${FLOWN} THEN hectares_covered ELSE 0 END), 0) AS flown_hectares,
        COALESCE(SUM(CASE WHEN ${FLOWN} THEN (SELECT COUNT(*) FROM detections WHERE detections.mission_id = missions.id) ELSE 0 END), 0) AS flown_detections
      FROM missions WHERE farm_id = ?${scopeIds ? ` AND field_id IN (${scopeIds.map(() => '?').join(', ')})` : ''}`,
      [farmId, ...(scopeIds ?? [])],
    ),
    [] as Record<string, unknown>[],
  )
  const row = rows[0] ?? {}
  return {
    scheduled: Number(row.scheduled ?? 0),
    flown: Number(row.flown ?? 0),
    completed: Number(row.completed ?? 0),
    completedHectares: round(Number(row.completed_hectares ?? 0)),
    flownHectares: round(Number(row.flown_hectares ?? 0)),
    flownDetections: Number(row.flown_detections ?? 0),
  }
}

/** Counts over every detection on the holding, not the page a list shows. */
export interface DetectionTotals {
  open: number
  resolved: number
  highOpen: number
  /** The newest open detection counted, so an action on "all open" covers these and no later find. */
  newestOpenId: number
}

export async function detectionTotals(farmId: number, allowedFieldIds?: number[] | null, filter: DetectionFilter = {}): Promise<DetectionTotals> {
  const scopeIds = fieldScope(allowedFieldIds)
  if (scopeIds?.length === 0)
    return { open: 0, resolved: 0, highOpen: 0, newestOpenId: 0 }
  const resolved = RESOLVED_DETECTION_STATES.map(() => '?').join(', ')
  const narrowed = ([['field_id', filter.fieldId], ['kind', filter.kind], ['severity', filter.severity]] as const)
    .flatMap(([column, value]) => value ? [[column, value] as const] : [])
  const rows = await safely(
    () => db.unsafe<Record<string, unknown>>(
      `SELECT
        COALESCE(SUM(CASE WHEN detections.status IN (${resolved}) THEN 0 ELSE 1 END), 0) AS open,
        COALESCE(SUM(CASE WHEN detections.status IN (${resolved}) THEN 1 ELSE 0 END), 0) AS resolved,
        COALESCE(SUM(CASE WHEN detections.status NOT IN (${resolved}) AND detections.severity = 'high' THEN 1 ELSE 0 END), 0) AS high_open,
        COALESCE(MAX(CASE WHEN detections.status IN (${resolved}) THEN 0 ELSE detections.id END), 0) AS newest_open_id
      FROM detections
      WHERE detections.farm_id = ?${scopeIds ? ` AND detections.field_id IN (${scopeIds.map(() => '?').join(', ')})` : ''}${narrowed.map(([column]) => ` AND detections.${column} = ?`).join('')}`,
      [...RESOLVED_DETECTION_STATES, ...RESOLVED_DETECTION_STATES, ...RESOLVED_DETECTION_STATES, ...RESOLVED_DETECTION_STATES, farmId, ...(scopeIds ?? []), ...narrowed.map(([, value]) => value)],
    ),
    [] as Record<string, unknown>[],
  )
  const row = rows[0] ?? {}
  return { open: Number(row.open ?? 0), resolved: Number(row.resolved ?? 0), highOpen: Number(row.high_open ?? 0), newestOpenId: Number(row.newest_open_id ?? 0) }
}

/** Every detection on the holding, newest first, read a page at a time: for exports, which must be complete, so a failed read throws. */
export async function everyDetectionFor(farmId: number, allowedFieldIds: number[] | null = null): Promise<DashboardDetectionRow[]> {
  const rows: DashboardDetectionRow[] = []
  let beforeId: number | undefined
  for (;;) {
    const page = await detectionsFor(farmId, EXPORT_PAGE, allowedFieldIds, { beforeId, strict: true })
    rows.push(...page)
    if (page.length < EXPORT_PAGE)
      return rows
    beforeId = page[page.length - 1]!.id
  }
}

/**
 * Recent findings on the holding, from its flights and added by hand, newest
 * first and bounded.
 */
export async function detectionsFor(
  farmId: number,
  limit = MAX_DETECTIONS_LIST,
  allowedFieldIds?: number[] | null,
  options: DetectionListOptions = {},
): Promise<DashboardDetectionRow[]> {
  const scopeIds = fieldScope(allowedFieldIds)
  if (scopeIds?.length === 0)
    return []
  const read = options.strict ? (async run => await run()) as QueryFallback : safely
  const fields = await read(
    () => (scopeIds
      ? Field.where('farm_id', farmId).whereIn('id', scopeIds).get()
      : Field.where('farm_id', farmId).get()),
    [],
  )
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))

  const rows = await read(
    () => {
      let query = db.selectFrom('detections')
        // A finding somebody added by hand has no flight.
        .leftJoin('missions', 'missions.id', '=', 'detections.mission_id')
        .select([
          'detections.id as id',
          'detections.kind as kind',
          'detections.latitude as latitude',
          'detections.longitude as longitude',
          'detections.label as label',
          'detections.severity as severity',
          'detections.status as status',
          'detections.confidence as confidence',
          'detections.field_id as field_id',
          'detections.mission_id as mission_id',
          'detections.created_at as created_at',
          'missions.flown_at as flown_at',
        ])
        // The detection's own farm, not its flight's: the index on (farm_id, id)
        // then hands the newest rows over in order, however many there are.
        .where('detections.farm_id', '=', farmId)
      if (scopeIds)
        query = query.where('detections.field_id', 'in', scopeIds)
      if (options.state === 'open')
        query = query.where('detections.status', 'not in', RESOLVED_DETECTION_STATES)
      else if (options.state === 'resolved')
        query = query.where('detections.status', 'in', RESOLVED_DETECTION_STATES)
      if (options.beforeId !== undefined)
        query = query.where('detections.id', '<', options.beforeId)
      if (options.filter?.fieldId)
        query = query.where('detections.field_id', '=', options.filter.fieldId)
      if (options.filter?.kind)
        query = query.where('detections.kind', '=', options.filter.kind)
      if (options.filter?.severity)
        query = query.where('detections.severity', '=', options.filter.severity)
      // The work queue puts the worst first, so the patch that needed spraying
      // yesterday is not buried under newer, milder ones.
      if (options.worstFirst)
        query = query.orderByRaw(sql.raw(`CASE detections.severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 WHEN 'low' THEN 2 ELSE 3 END`))
      return query
        .orderBy('detections.id', 'desc')
        .limit(limit)
        .offset(Math.max(0, Math.floor(options.offset ?? 0)))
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
    foundOn: isoDay(row.mission_id === null ? row.created_at : row.flown_at),
    missionId: row.mission_id === null ? null : Number(row.mission_id),
    byHand: row.mission_id === null,
    // The column defaults to 0, which means nothing was recorded.
    confidence: Number(row.confidence) > 0 ? Number(row.confidence) : null,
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

  let farm: AccessibleHolding | { id: number | string, name?: unknown, region?: unknown, hectares?: unknown, segment?: unknown, accessVia?: AccessibleHolding['accessVia'], role?: string, allowedFieldIds?: number[] | null, grants?: DelegatedGrantScope[] } | null = null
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
  // A flight just booked sorts by when it was booked, next to the ones flown lately.
  const recentMissions = flightsScope !== null && flightsScope.length === 0
    ? []
    : await safely(
        () => (flightsScope
          ? db.selectFrom('missions').selectAll().where('farm_id', '=', farmId).where('field_id', 'in', flightsScope)
          : db.selectFrom('missions').selectAll().where('farm_id', '=', farmId))
          .orderByRaw(sql.raw(`${HAPPENED} DESC`)).orderBy('id', 'desc').limit(8).execute() as Promise<Record<string, unknown>[]>,
        [] as Record<string, unknown>[],
      )

  // Aggregate MAX(flown_at) per field in SQL (`GROUP BY`) instead of loading every completed mission into JS memory.
  const completedSummary = flightsScope !== null && flightsScope.length === 0
    ? []
    : await safely(
        () => db.unsafe<{ field_id: unknown, last_flown: unknown }>(
          `SELECT field_id, MAX(flown_at) AS last_flown
           FROM missions
           WHERE farm_id = ? AND status = 'complete'
           GROUP BY field_id`,
          [farmId],
        ),
        [] as { field_id: unknown, last_flown: unknown }[],
      )

  // Aggregate detection counts in SQL (`GROUP BY`) instead of loading every detection row into JS memory.
  const detectionSummary = detectionsScope !== null && detectionsScope.length === 0
    ? []
    : await safely(
    () => db.unsafe<{ field_id: unknown, mission_id: unknown, total: unknown }>(
      `SELECT detections.field_id AS field_id, detections.mission_id AS mission_id, COUNT(*) AS total
       FROM detections
       WHERE detections.farm_id = ?
       GROUP BY detections.field_id, detections.mission_id`,
      [farmId],
    ),
    [] as { field_id: unknown, mission_id: unknown, total: unknown }[],
  )

  const period = periodFor(new Date())
  const mapSummary = await safely(async () => {
    const rows = await db.unsafe<{ field_id: unknown, status: unknown, treated_hectares: unknown, evidence: unknown }>(`SELECT t.field_id, t.status, t.treated_hectares, a.evidence
      FROM treatment_maps t JOIN missions m ON m.id = t.mission_id AND m.field_id = t.field_id
      LEFT JOIN confirmed_applications a ON a.treatment_map_id = t.id AND a.farm_id = m.farm_id AND a.field_id = m.field_id
      WHERE m.farm_id = ? AND ((t.status = 'ready' AND a.id IS NULL)
      OR (a.applied_at >= ? AND a.applied_at <= ?))
      UNION ALL SELECT field_id, 'applied', NULL, evidence FROM confirmed_applications
      WHERE farm_id = ? AND treatment_map_id IS NULL AND applied_at >= ? AND applied_at <= ?`, [farmId, period.from, period.until, farmId, period.from, period.until])
    const passes = []
    let prescribed = 0
    for (const row of rows) {
      const fieldId = Number(row.field_id)
      if (scopeSet && !scopeSet.has(fieldId)) continue
      if (row.evidence) {
        try {
          const parsed = typeof row.evidence === 'string' ? JSON.parse(row.evidence) : row.evidence
          // A nitrogen dressing is not a spray pass, as in the holding report.
          if (isNitrogenEvidence(parsed))
            continue
          const ha = Number(parsed?.treatedHectares)
          if (Number.isFinite(ha) && ha >= 0)
            passes.push({ fieldId, hectares: ha, nitrogenKg: null })
        }
        catch {
          log.warn(`[dashboard] the evidence of a treatment map on field ${fieldId} could not be read; its area is left out of the totals`)
        }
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
    const inc = Number(row.total)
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
    const flown = isoDay(mission.last_flown)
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
    id: Number(row.id),
    field: fieldNames.get(Number(row.field_id)) ?? '',
    flownOn: isoDay(row.flown_at),
    plannedFrom: isoDay(row.planned_from),
    plannedUntil: isoDay(row.planned_until),
    status: String(row.status ?? ''),
    detections: detectionsByMission.get(Number(row.id)) ?? 0,
    hectares: Number(row.hectares_covered ?? 0),
  }))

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
