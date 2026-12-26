/** The ground a move crosses, and every reason not to cross it now. */

import type { Ring, Vec } from '../geometry'
import type { Corridor } from '../planner'
import type { LonLat } from '../../geospatial/parcel-import'
import { db } from '@stacksjs/database'
import { liveScopes } from '../../capabilities'
import { canonicalJson, sha256Hex } from '../../security/privacy'
import { dispatch } from '@stacksjs/events'
import Field from '../../../Models/Field'
import Herd from '../../../Models/Herd'
import HerdMove from '../../../Models/HerdMove'
import SecurityIncident from '../../../Models/SecurityIncident'
import { projectHolding } from '../../geospatial/parcel-import'
import { isHoldingFeatureEnabled } from '../../security/feature-killswitch'
import { checkFieldEntryClearance } from '../../agronomy/phi-rei-lockout'
import { ringCentroid, vec } from '../geometry'
import { corridorClearanceM, planCorridor } from '../planner'
import { EMERGENCY_REASONS, MoveConflict } from './scope'
import { exclusionsReadable, parseExclusions, parseGates } from './inputs'

/**
 * Require holding-wide active ops approval (`field_id == null`) OR active
 * approvals covering EVERY traversed block in `blockIds`.
 */
export function approvalsCoverAllBlocks(approvals: any[], blockIds: number[]): boolean {
  // A switched-off field override hands its block back to the holding scope.
  const live = liveScopes(approvals)
  const holding = live.find(row => row.field_id == null)
  return blockIds.length > 0 && blockIds.every(id =>
    (live.find(row => Number(row.field_id) === id) ?? holding)?.status === 'active')
}

function checkGrazingLockoutsForBlocks(farmId: number, blockIds: number[], now: Date): string | null {
  const checkedAtIso = now.toISOString()
  for (const fieldId of blockIds) {
    const clearance = checkFieldEntryClearance(farmId, fieldId, 'livestock_graze', checkedAtIso)
    if (!clearance.cleared) {
      const first = clearance.blockingLockouts[0]
      return first
        ? `Block ${fieldId} is under active pesticide grazing lockout: ${first.reason} (blocked until ${clearance.blockedUntil ?? first.expiresAt}).`
        : `Block ${fieldId} is under an active PHI/REI pesticide grazing lockout.`
    }
  }
  return null
}

export function traversedBlocksFromMove(move: any): number[] {
  try {
    const route = typeof move.corridor === 'string' ? JSON.parse(move.corridor) : move.corridor
    const ids = route?.fieldPath
    if (route?.assumed !== false || !Array.isArray(ids) || ids.length < 2
      || ids.length !== route.hops + 1 || new Set(ids).size !== ids.length
      || !ids.every(id => Number.isSafeInteger(id) && id > 0)
      || ids[0] !== Number(move.from_field_id) || ids.at(-1) !== Number(move.to_field_id)
      || !Array.isArray(route.points) || route.points.length < 2
      || !route.points.every((point: unknown) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)))
      return []
    return ids
  }
  catch {
    return []
  }
}

export function routeFrame(fields: any[]) {
  const surveyed = fields.filter(f => f.world_geometry)
  if (surveyed.length && surveyed.length !== fields.length)
    throw new MoveConflict('Survey all blocks in the same coordinate system before planning.')
  if (!surveyed.length)
    return { fields, scale: undefined, gate: (point: Vec) => point }
  const geometry = surveyed.map(f => typeof f.world_geometry === 'string' ? JSON.parse(f.world_geometry) : f.world_geometry)
  const frame = projectHolding(geometry)
  function project(index: number, [x, y]: LonLat): LonLat {
    const [west, south, east, north] = geometry[index].bbox
    return frame.project([west + (x - 0.04) / 0.92 * (east - west), north - (y - 0.04) / 0.92 * (north - south)])
  }
  return {
    scale: frame.metresPerUnit,
    gate: (point: Vec) => vec(...project(0, [point.x, point.y])),
    fields: fields.map((f, index) => ({
      id: f.id,
      hectares: f.hectares,
      boundary: frame.parcels[index]!.ring,
      gates: parseGates(f.gates).map(g => {
        const [x, y] = project(index, [g.x, g.y])
        return { ...g, x, y }
      }),
      exclusions: [...frame.parcels[index]!.holes, ...parseExclusions(f.exclusions).map(r => r.map(p => project(index, p)))],
    })),
  }
}

/**
 * The survey frame a stored corridor was planned in, when every block on its
 * path is still surveyed as it was then; otherwise null.
 */
function surveyedRouteFrame(stored: { fieldPath?: unknown, surveyRevision?: unknown } | null, fieldsById: Map<number, any>) {
  const fieldPath = Array.isArray(stored?.fieldPath) ? (stored.fieldPath as unknown[]).map(Number) : []
  if (fieldPath.length < 2 || typeof stored?.surveyRevision !== 'string')
    return null
  const routeFields = fieldPath.map(id => fieldsById.get(id))
  if (routeFields.some(field => !field?.world_geometry) || surveyRevision(routeFields) !== stored.surveyRevision)
    return null
  return projectHolding(routeFields.map(field => typeof field.world_geometry === 'string' ? JSON.parse(field.world_geometry) : field.world_geometry))
}

/** Whether a move can be exported as a flight plan: planned over blocks still surveyed as they were. */
export function geoExportable(corridor: unknown, fieldsById: Map<number, any>): boolean {
  try {
    const stored = typeof corridor === 'string' && corridor ? JSON.parse(corridor) : null
    return Array.isArray(stored?.points) && stored.points.length >= 2 && surveyedRouteFrame(stored, fieldsById) !== null
  }
  catch {
    return false
  }
}

/** A latitude and longitude pair, in that order, as flight-plan formats take them. */
export type LatLon = [number, number]

/**
 * A move's corridor and no-fly rings in latitude and longitude, for the
 * flight-plan exports. Only a route planned over surveyed blocks has a real
 * position: their survey geometry fixes where each point of the plan lies on
 * the ground. A route drawn on blocks with no survey, or one whose blocks were
 * resurveyed since it was planned, has none, and null is returned rather than
 * a position made up for it. So is a route whose stored no-fly rings cannot be
 * read: a plan without them would fly the drone through them.
 */
export async function moveGeoPath(move: { farm_id?: unknown, corridor?: unknown, exclusions?: unknown }): Promise<{ corridor: LatLon[], exclusions: LatLon[][] } | null> {
  let stored: { points?: unknown, fieldPath?: unknown, surveyRevision?: unknown } | null = null
  try {
    stored = typeof move.corridor === 'string' && move.corridor ? JSON.parse(move.corridor) : null
  }
  catch {
    return null
  }
  const points = Array.isArray(stored?.points) ? stored.points as [number, number][] : []
  const fieldPath = Array.isArray(stored?.fieldPath) ? (stored.fieldPath as unknown[]).map(Number) : []
  if (points.length < 2 || fieldPath.length < 2 || typeof stored?.surveyRevision !== 'string')
    return null

  const rows = await Field.whereIn('id', fieldPath).where('farm_id', Number(move.farm_id)).get() as any[]
  const frame = surveyedRouteFrame(stored, new Map(rows.map(row => [Number(row.id), row])))
  if (!frame)
    return null
  const toLatLon = ([x, y]: [number, number]): LatLon => {
    const [lon, lat] = frame.unproject([Number(x), Number(y)])
    return [Number(lat.toFixed(7)), Number(lon.toFixed(7))]
  }
  let exclusions: [number, number][][] = []
  try {
    const parsed = typeof move.exclusions === 'string' && move.exclusions ? JSON.parse(move.exclusions) : []
    exclusions = Array.isArray(parsed) ? parsed : []
  }
  catch {
    return null
  }
  if (points.some(p => !Number.isFinite(Number(p?.[0])) || !Number.isFinite(Number(p?.[1]))))
    return null
  return {
    corridor: points.map(toLatLon),
    exclusions: exclusions.filter(r => Array.isArray(r) && r.length >= 3).map(r => r.map(toLatLon)),
  }
}

export function surveyRevision(fields: any[]) {
  return sha256Hex(canonicalJson(fields.map(f => ({
    id: Number(f.id), gates: f.gates ?? null, hectares: f.hectares, boundary: f.boundary ?? null,
    world: f.world_geometry ?? null, exclusions: f.exclusions ?? null,
  })).sort((a, b) => a.id - b.id)))
}

/** Unresolved incidents that keep a drive out of a block. */
async function openThreats(farmId: number): Promise<any[]> {
  return await SecurityIncident.where('farm_id', farmId)
    .whereIn('status', ['open', 'verifying', 'escalated'])
    .whereIn('threat_kind', ['predator', 'fence_fault', 'theft_livestock', 'fire_hotspot', 'gate_stuck_open']).get() as any[]
}

/**
 * Whether an open threat refuses this route.
 *
 * A threat on a block the mob would enter always does. The block it stands on
 * is different: with a fire or a broken fence there, leaving is the point, so
 * an emergency move ignores a threat on the origin, and only on the origin.
 *
 * A threat with no block recorded could be anywhere. An ordinary move can wait
 * until somebody has placed it, so it refuses. An emergency move cannot: the
 * report nobody has placed is often the same fire, and holding the animals in
 * it is the worse mistake. It goes ahead with a warning, and a person who can
 * see the ground still has to authorise it.
 */
function threatRefuses(threat: any, ids: number[], emergency: boolean): boolean {
  const fieldId = Number(threat.field_id)
  if (!fieldId)
    return !emergency
  return (emergency ? ids.slice(1) : ids).includes(fieldId)
}

/** Whether the holding has an open threat nobody has placed on a block. */
export async function hasUnplacedThreat(farmId: number): Promise<boolean> {
  return (await openThreats(farmId)).some(threat => !Number(threat.field_id))
}

const UNPLACED_THREAT_WARNING = 'An open incident on this holding has no block recorded. Check the route and the destination before the drones fly.'

export async function emergencyWarnings(farmId: number, reason: string): Promise<string[]> {
  return EMERGENCY_REASONS.has(reason) && await hasUnplacedThreat(farmId) ? [UNPLACED_THREAT_WARNING] : []
}

export async function checkRoute(farmId: number, herd: any, ids: number[], corridor: Corridor, now: Date, options: { reason: string, moveId?: number, replacesMoveId?: number }): Promise<string | null> {
  const { reason, moveId, replacesMoveId } = options
  if (!isHoldingFeatureEnabled('autonomous_herding', farmId).enabled)
    return 'Automated herding is disabled.'
  if (!ids.length)
    return 'Replan through confirmed gates with a complete block path.'
  if (herd?.status !== 'grazing' || Number(herd.field_id) !== ids[0] || !Number.isSafeInteger(herd.head_count) || herd.head_count <= 0)
    return 'Verify the grazing mob, its location and head count.'
  const fields = await Field.where('farm_id', farmId).whereIn('id', ids).where('status', 'active').get() as any[]
  if (fields.length !== ids.length)
    return 'Every block on the route must be active.'
  if (moveId && (corridor as any).surveyRevision !== surveyRevision(fields))
    return 'The gate or parcel survey changed. Replan before dispatch.'
  if (!fields.every(field => exclusionsReadable(field.exclusions)))
    return 'A no-fly area on this route cannot be read. Draw it again on the map.'
  const frame = routeFrame(fields)
  const exclusions = parseExclusions(...frame.fields.map(f => f.exclusions))
  const scale = frame.scale ?? 1000
  if (!(corridorClearanceM(corridor, exclusions, scale) > (corridor.width ?? 0) * scale / 2))
    return 'The route crosses a recorded hazard.'
  const emergency = EMERGENCY_REASONS.has(reason)
  if ((await openThreats(farmId)).some(threat => threatRefuses(threat, ids, emergency)))
    return 'An unresolved security incident blocks this route.'
  const others = await Herd.where('farm_id', farmId).whereIn('status', ['grazing', 'moving']).get() as any[]
  for (const other of others) {
    if (Number(other.id) === Number(herd.id))
      continue
    if (ids.includes(Number(other.field_id)))
      return 'Another mob occupies this route.'
    if (other.status === 'moving' && !other.field_id) {
      const pending = await HerdMove.where('herd_id', Number(other.id)).where('farm_id', farmId).orderByDesc('id').first()
      const reserved = traversedBlocksFromMove(pending)
      if (!reserved.length || reserved.some(id => ids.includes(id)))
        return 'Confirm the location of the interrupted mob first.'
    }
  }
  const live = await HerdMove.where('farm_id', farmId).whereIn('status', ['planned', 'authorised', 'flying']).get() as any[]
  for (const other of live) {
    if (Number(other.id) === moveId || Number(other.id) === replacesMoveId)
      continue
    const reserved = traversedBlocksFromMove(other)
    if (!reserved.length || reserved.some(id => ids.includes(id)))
      return 'Another live move reserves this route or needs replanning.'
  }
  // The mob may always leave the block it stands on: a sprayed one is what it has to get off.
  return checkGrazingLockoutsForBlocks(farmId, ids.slice(1), now)
}

/** What the planner chose for a move's route, for the page to describe. */
export interface MoveRoute {
  hops: number
  blocks: number
  gateAssumed: boolean
  /** Metres to the nearest hazard; null when none lies along the corridor; undefined when the plan predates recording it. */
  clearanceM?: number | null
}

/**
 * Check whether the mob is still inside its mandatory post-move rest period
 * from a recently completed or aborted move.
 */
export async function restCooldownMinutesRemaining(herdId: number, now: Date): Promise<number> {
  // Only the drives whose rest still runs, and only the columns it is worked
  // out from: a mob keeps every move it has ever made, each with a corridor of
  // several kilobytes.
  const recent = await db.unsafe<{ completed_at: string, rest_after_minutes: number | null }>(
    `SELECT completed_at, rest_after_minutes FROM herd_moves
     WHERE herd_id = ? AND status IN ('complete', 'aborted') AND started_at IS NOT NULL
       AND unixepoch(completed_at) + COALESCE(NULLIF(rest_after_minutes, 0), 120) * 60 >= unixepoch(?)`,
    [herdId, now.toISOString()],
  )
  let remaining = 0
  for (const drive of recent) {
    const end = Date.parse(drive.completed_at)
    const minutes = Number(drive.rest_after_minutes) || 120
    if (Number.isFinite(end))
      remaining = Math.max(remaining, Math.ceil((end - now.getTime()) / 60000 + minutes))
  }
  return remaining
}

/** A square around a centroid, for a block whose boundary was never drawn. */
function fallbackRing(): Ring {
  return [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]]
}

export interface PlannedCorridor {
  corridor: Corridor
  gate: Vec
  gateAssumed: boolean
  metresPerUnit: number
  clearanceM: number
}

/** Work out the route, without touching the database. Exported so it can be tested. */
export function corridorFor(
  fromBoundary: Ring,
  toBoundary: Ring,
  head: number,
  metresPerUnit: number,
  exclusions: Ring[] = [],
  gate?: Vec,
): PlannedCorridor {
  const from = fromBoundary.length > 2 ? fromBoundary : fallbackRing()
  const to = toBoundary.length > 2 ? toBoundary : fallbackRing()

  const assumed = !gate
  const opening = gate ?? (() => {
    const a = ringCentroid(from)
    const b = ringCentroid(to)
    return vec((a.x + b.x) / 2, (a.y + b.y) / 2)
  })()

  const corridor = planCorridor({
    fromBlock: from,
    toBlock: to,
    gate: opening,
    exclusions,
    metresPerUnit,
    head,
  })

  return {
    corridor,
    gate: opening,
    gateAssumed: assumed,
    metresPerUnit,
    clearanceM: corridorClearanceM(corridor, exclusions, metresPerUnit),
  }
}

export function moveRoute(raw: unknown): MoveRoute | null {
  let corridor: Record<string, unknown> | null = null
  try {
    corridor = typeof raw === 'string' && raw ? JSON.parse(raw) : null
  }
  catch {
    return null
  }
  if (!corridor || typeof corridor !== 'object')
    return null
  const fieldPath = Array.isArray(corridor.fieldPath) ? corridor.fieldPath : []
  return {
    hops: Math.max(1, Number(corridor.hops) || 1),
    blocks: Math.max(2, fieldPath.length),
    gateAssumed: corridor.assumed === true,
    ...('clearanceM' in corridor
      ? { clearanceM: typeof corridor.clearanceM === 'number' && Number.isFinite(corridor.clearanceM) ? corridor.clearanceM : null }
      : {}),
  }
}
