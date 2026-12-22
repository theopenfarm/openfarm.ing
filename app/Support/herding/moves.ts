/**
 * Planning, authorising, starting, finishing and stopping a herding move.
 *
 * The endpoints in `app/Actions/Herding/` are thin on purpose: each one reads a
 * request, calls one function here and turns the answer into a response. The
 * decisions - which holdings a caller owns, what hazards and surveyed gates
 * belong to those blocks, whether the mob has finished its mandatory rest
 * window, whether weather/THI and species habituation allow flight, the
 * complete welfare envelope frozen at authorisation, and closed-loop post-move
 * herd calibration - all live here.
 */

import type { EnvelopeContext, GroundCondition, PressureProfile, WeatherConditions } from './envelope'
import type { HerdPriorKnowledge } from './environment'
import type { Ring, Vec } from './geometry'
import type { Corridor, GateLink } from './planner'
import type { MoveAction } from './state'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { liveScopes } from '../capabilities'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { requireOperationalStore } from '../sqlite-kv'
import { dispatch } from '@stacksjs/events'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import Herd from '../../Models/Herd'
import HerdMove from '../../Models/HerdMove'
import Mission from '../../Models/Mission'
import SecurityIncident from '../../Models/SecurityIncident'
import type { LonLat } from '../geospatial/parcel-import'
import { projectHolding } from '../geospatial/parcel-import'
import { isHoldingFeatureEnabled } from '../security/feature-killswitch'
import { checkFieldEntryClearance } from '../agronomy/phi-rei-lockout'
import { assessPreflightWelfare, envelopeFor } from './envelope'
import type { DriveReading } from './weather'
import { civilHour, readDriveWeather } from './weather'
import { ringCentroid, vec } from './geometry'
import { corridorClearanceM, planChainedCorridor, planCorridor, shortestGatePath } from './planner'
import { expiryFrom, hasExpired, PROPOSAL_WINDOW_MINUTES, transition } from './state'
import { scoreMoveOutcome } from './welfare-report'
import { escapeMarkup } from '../markup'

/** Single holding ID or list of owned holding IDs for multi-holding accounts. */
export type FarmScope = number | number[]

function normaliseFarmIds(scope: FarmScope): number[] {
  const raw = Array.isArray(scope) ? scope : [scope]
  return [...new Set(raw.map(Number).filter(id => Number.isInteger(id) && id > 0))]
}

/**
 * Require holding-wide active ops approval (`field_id == null`) OR active
 * approvals covering EVERY traversed block in `blockIds`.
 */
function approvalsCoverAllBlocks(approvals: any[], blockIds: number[]): boolean {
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

function traversedBlocksFromMove(move: any): number[] {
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

class MoveConflict extends Error {}

// Take the holding write lock before reading any reservations. Model calls
// join the transaction, so a competing plan sees the committed route.
async function withHoldingLock(farmId: number, run: () => Promise<MoveResult>): Promise<MoveResult> {
  try {
    requireOperationalStore()
    return await db.transaction(async (tx) => {
      const locked = await tx.updateTable('farms').set({ id: farmId }).where('id', '=', farmId).returning('id').executeTakeFirst()
      if (!locked)
        throw new MoveConflict('Holding unavailable.')
      return run()
    }, sqliteWriteOptions())
  }
  catch (error) {
    if (error instanceof MoveConflict)
      return { ok: false, status: 409, error: error.message }
    throw error
  }
}

function routeFrame(fields: any[]) {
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
function geoExportable(corridor: unknown, fieldsById: Map<number, any>): boolean {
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
 * a position made up for it.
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
  catch {}
  if (points.some(p => !Number.isFinite(Number(p?.[0])) || !Number.isFinite(Number(p?.[1]))))
    return null
  return {
    corridor: points.map(toLatLon),
    exclusions: exclusions.filter(r => Array.isArray(r) && r.length >= 3).map(r => r.map(toLatLon)),
  }
}

function surveyRevision(fields: any[]) {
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

async function emergencyWarnings(farmId: number, reason: string): Promise<string[]> {
  return EMERGENCY_REASONS.has(reason) && await hasUnplacedThreat(farmId) ? [UNPLACED_THREAT_WARNING] : []
}

async function checkRoute(farmId: number, herd: any, ids: number[], corridor: Corridor, now: Date, options: { reason: string, moveId?: number, replacesMoveId?: number }): Promise<string | null> {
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
  return checkGrazingLockoutsForBlocks(farmId, ids, now)
}

export function emitMoveUpdated(move: any): void {
  if (move)
    void Promise.resolve(dispatch('herdmove:updated', move)).catch(() => {})
}

export function herdPriorKnowledgeFromRow(
  herd: {
    observed_flight_zone_m?: number | null
    calm_moves_completed?: number | null
    has_breeding_male?: boolean | null
    pressure_profile?: string | null
  },
  recentMoves?: { peak_altitude_m?: number | null, peak_distress?: number | null, closest_approach_m?: number | null }[],
): HerdPriorKnowledge {
  const observedFlightZoneM = Math.max(0, Number(herd.observed_flight_zone_m ?? 0))
  const calmMovesCompleted = Math.max(0, Number(herd.calm_moves_completed ?? 0))
  const validMoves = (recentMoves ?? []).filter(m => Number(m.peak_altitude_m ?? 0) > 0)
  const preferredMinAltitudeM = validMoves.length > 0
    ? Number((validMoves.reduce((sum, m) => sum + Number(m.peak_altitude_m ?? 0), 0) / validMoves.length * 0.72).toFixed(1))
    : undefined
  const flightyMobDetected = validMoves.some(m => Number(m.peak_distress ?? 0) >= 0.72)
  const defensiveMobDetected = Boolean(herd.has_breeding_male)
  return {
    observedFlightZoneM,
    preferredMinAltitudeM,
    flightyMobDetected,
    defensiveMobDetected,
    calmMovesCompleted,
  }
}

export interface MoveResult {
  ok: boolean
  /** The row, as the API serves it. */
  move?: Record<string, unknown>
  error?: string
  /** Non-blocking welfare advisories surfaced to the operator. */
  warnings?: string[]
  /** HTTP status the caller should answer with. */
  status?: number
}

export interface SurveyedGate {
  toFieldId: number
  x: number
  y: number
  widthM?: number
  label?: string
}

export interface PlanRequest {
  farmId: number
  herdId: number
  toFieldId: number
  reason?: string
  /** Optional explicit gate override, in normalised field space. */
  gate?: Vec
  /** Optional weather conditions to evaluate pre-flight welfare against. */
  weather?: WeatherConditions
  /** Weather already read for the mob's block. A caller inside a transaction must pass it: planning would fetch it there. */
  reading?: DriveReading
  /** Aircraft coordination mode (`single` or cooperative 2-drone `brace`). */
  fleetMode?: 'single' | 'brace'
}

/**
 * The abort reasons the system writes itself, stored as codes so each page
 * can say them in its own language. A reason a person or a device sends is
 * their own text and is stored and shown as it was written.
 */
export const SYSTEM_ABORT_REASONS = ['stopped_manually', 'animals_missing', 'emergency_halt'] as const
export type SystemAbortReason = typeof SYSTEM_ABORT_REASONS[number]

/** The outcome columns a stopped move leaves unknown: a stop is never a scored completion. */
export const STOP_CLEARS = ['peak_mob_speed_ms', 'drive_minutes', 'closest_approach_m', 'peak_altitude_m',
  'peak_distress', 'peak_received_spl_db', 'ease_offs', 'head_stragglers', 'head_after',
  'stockmanship_score', 'score_breakdown', 'battery_end_pct', 'relief_swaps', 'speaker_cues', 'observed_flight_zone_m'] as const

export function systemAbortReason(value: unknown): SystemAbortReason | null {
  return (SYSTEM_ABORT_REASONS as readonly unknown[]).includes(value) ? value as SystemAbortReason : null
}

/** What the planner chose for a move's route, for the page to describe. */
export interface MoveRoute {
  hops: number
  blocks: number
  gateAssumed: boolean
  /** Metres to the nearest hazard; null when none lies along the corridor; undefined when the plan predates recording it. */
  clearanceM?: number | null
}

export interface CompleteMoveOutcome {
  peakMobSpeedMs: number
  driveMinutes: number
  closestApproachM: number
  peakAltitudeM?: number
  peakDistress?: number
  peakReceivedSplDb?: number
  easeOffs?: number
  speakerCues?: number
  observedFlightZoneM?: number
  headAfter: number
  stragglers: number
  batteryEndPct?: number
  reliefSwaps?: number
  summary?: string
}

export interface HerdWelfareTrend {
  movesAnalysed: number
  abortedCount: number
  avgEaseOffs: number
  avgPeakSplDb: number
  avgStragglerRate: number
  recommendedProfile: PressureProfile | null
  advisory: string
}

export interface AbortMoveTelemetry {
  peakMobSpeedMs?: number
  driveMinutes?: number
  closestApproachM?: number
  peakAltitudeM?: number
  peakDistress?: number
  peakReceivedSplDb?: number
  easeOffs?: number
  speakerCues?: number
  observedFlightZoneM?: number
  stragglers?: number
  batteryEndPct?: number
  reliefSwaps?: number
}

const VALID_GROUNDS = new Set<GroundCondition>(['dry', 'wet', 'muddy', 'icy'])

/** Parse optional weather fields from an HTTP request or plain input map. */
export function parseWeatherFromRequest(
  get: (key: string) => unknown,
): WeatherConditions | undefined {
  const optNum = (key: string): number | undefined => {
    const raw = get(key)
    if (raw == null || (typeof raw === 'string' && raw.trim() === ''))
      return undefined
    const v = Number(raw)
    // Preserve NaN for malformed non-empty numeric values so assessPreflightWelfare fails closed instead of silently ignoring them.
    return Number.isFinite(v) ? v : Number.NaN
  }
  const rawGround = get('ground')
  const groundTrimmed = rawGround == null ? '' : String(rawGround).trim().toLowerCase()
  const groundValue: GroundCondition | undefined = groundTrimmed === ''
    ? undefined
    : (VALID_GROUNDS.has(groundTrimmed as GroundCondition)
        ? (groundTrimmed as GroundCondition)
        : (groundTrimmed as GroundCondition))
  const lowRaw = get('low_light')
  const weather: WeatherConditions = {
    temperatureC: optNum('temperature_c'),
    humidityPercent: optNum('humidity_percent'),
    windSpeedMs: optNum('wind_speed_ms'),
    windGustMs: optNum('wind_gust_ms'),
    localHour: optNum('local_hour'),
    ground: groundValue,
    lowLight: lowRaw === true || lowRaw === 'true' || lowRaw === '1' ? true : undefined,
  }
  const hasAny = Object.values(weather).some(v => v !== undefined)
  return hasAny ? weather : undefined
}

const REASONS = new Set(['rotation', 'gather', 'hazard', 'fence_breach', 'weather', 'manual'])
const EMERGENCY_REASONS = new Set(['hazard', 'fence_breach'])

/** Parse a stored boundary ring, tolerating the empty and the malformed. */
function ring(value: unknown): Ring {
  if (!value)
    return []

  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed))
      return []

    return parsed
      .filter((point: unknown) => Array.isArray(point) && point.length >= 2)
      .map((point: unknown[]) => [Number(point[0]), Number(point[1])] as [number, number])
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  }
  catch {
    return []
  }
}

/**
 * Parse hazard exclusion rings from a field's `exclusions` JSON column.
 * Supports both raw ring arrays (`[[[x, y], ...]]`) and labelled entries
 * (`[{ label, kind, ring: [[x, y], ...] }]`).
 */
export function parseExclusions(...values: unknown[]): Ring[] {
  const rings: Ring[] = []
  for (const value of values) {
    if (!value)
      continue
    try {
      const parsed = typeof value === 'string' ? JSON.parse(value) : value
      if (!Array.isArray(parsed))
        continue
      for (const item of parsed) {
        const candidate = (item && typeof item === 'object' && !Array.isArray(item) && 'ring' in item)
          ? ring((item as { ring?: unknown }).ring)
          : ring(item)
        if (candidate.length >= 3)
          rings.push(candidate)
      }
    }
    catch {
      // Malformed exclusion JSON is ignored rather than crashing planning.
    }
  }
  return rings
}

/** Parse surveyed gates from a field's `gates` JSON column. */
export function parseGates(value: unknown): SurveyedGate[] {
  if (!value)
    return []

  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value
    if (!Array.isArray(parsed))
      return []

    const gates: SurveyedGate[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object')
        continue
      const rec = item as Record<string, unknown>
      const toFieldId = Number(rec.to_field_id ?? rec.toFieldId ?? 0)
      const x = Number(rec.x)
      const y = Number(rec.y)
      if (!Number.isFinite(toFieldId) || toFieldId <= 0 || !Number.isFinite(x) || !Number.isFinite(y))
        continue
      const widthM = rec.width_m != null || rec.widthM != null ? Number(rec.width_m ?? rec.widthM) : undefined
      gates.push({
        toFieldId,
        x,
        y,
        widthM: widthM != null && Number.isFinite(widthM) && widthM > 0 ? widthM : undefined,
        label: rec.label != null ? String(rec.label) : undefined,
      })
    }
    return gates
  }
  catch {
    return []
  }
}

/** Find a surveyed gate connecting `fromFieldId` and `toFieldId` on either parcel. */
export function findSurveyedGate(
  fromGatesRaw: unknown,
  toGatesRaw: unknown,
  fromFieldId: number,
  toFieldId: number,
): SurveyedGate | null {
  const fromMatch = parseGates(fromGatesRaw).find(g => g.toFieldId === toFieldId)
  if (fromMatch)
    return fromMatch
  const toMatch = parseGates(toGatesRaw).find(g => g.toFieldId === fromFieldId)
  if (toMatch)
    return { ...toMatch, toFieldId }
  return null
}

/** Build the ethological & physiological context for `envelopeFor` from a Herd row. */
export function envelopeContextForHerd(herd: Record<string, unknown> | null | undefined, weather?: WeatherConditions): EnvelopeContext {
  return {
    species: herd?.species ? String(herd.species) : 'cattle',
    hasYoungAtFoot: Boolean(herd?.has_young_at_foot),
    heavilyPregnant: Boolean(herd?.heavily_pregnant),
    lactatingDairy: Boolean(herd?.lactating_dairy),
    birthingActive: Boolean(herd?.birthing_active),
    hasBreedingMale: Boolean(herd?.has_breeding_male),
    droneHabituated: Boolean(herd?.drone_habituated),
    observedFlightZoneM: Number(herd?.observed_flight_zone_m ?? 0) || undefined,
    weather,
  }
}

/**
 * Rolling welfare trend analysis across recent moves for one mob.
 * Automatically advises tightening the pressure profile when repeated moves
 * require high ease-offs or abort.
 */
export function analyseHerdWelfareTrends(
  recentMoves: {
    status: string
    easeOffs?: number
    peakReceivedSplDb?: number
    headBefore?: number
    stragglers?: number
  }[],
  currentProfile: PressureProfile = 'standard',
): HerdWelfareTrend {
  const window = recentMoves
    .filter(m => m.status === 'complete' || m.status === 'aborted')
    .slice(0, 5)

  if (window.length === 0) {
    return {
      movesAnalysed: 0,
      abortedCount: 0,
      avgEaseOffs: 0,
      avgPeakSplDb: 0,
      avgStragglerRate: 0,
      recommendedProfile: null,
      advisory: 'No completed moves recorded for this mob yet.',
    }
  }

  const abortedCount = window.filter(m => m.status === 'aborted').length
  const avgEaseOffs = window.reduce((s, m) => s + (m.easeOffs ?? 0), 0) / window.length
  const avgPeakSplDb = window.reduce((s, m) => s + (m.peakReceivedSplDb ?? 0), 0) / window.length
  const avgStragglerRate = window.reduce((s, m) => {
    const head = Math.max(m.headBefore ?? 1, 1)
    return s + (m.stragglers ?? 0) / head
  }, 0) / window.length

  let recommendedProfile: PressureProfile | null = null
  let advisory = 'Recent moves stayed calm and within the mob welfare envelope.'

  if (abortedCount >= 2 || avgEaseOffs >= 3.5 || (window.length >= 2 && avgPeakSplDb >= 51.5)) {
    const acousticNote = avgPeakSplDb >= 51.5 ? ` and averaged ${avgPeakSplDb.toFixed(1)} dB(A)` : ''
    if (currentProfile === 'calm') {
      recommendedProfile = 'standard'
      advisory = `This mob averaged ${avgEaseOffs.toFixed(1)} ease-offs (${abortedCount} aborted)${acousticNote} across its last ${window.length} moves. Tighten pressure profile from calm to standard.`
    }
    else if (currentProfile === 'standard') {
      recommendedProfile = 'shy'
      advisory = `This mob averaged ${avgEaseOffs.toFixed(1)} ease-offs (${abortedCount} aborted)${acousticNote} across its last ${window.length} moves. Tighten pressure profile from standard to shy.`
    }
    else {
      advisory = `This shy mob averaged ${avgEaseOffs.toFixed(1)} ease-offs (${abortedCount} aborted)${acousticNote} recently. Consider manual droving or shorter blocks.`
    }
  }
  else if (window.length >= 5 && currentProfile === 'shy' && abortedCount === 0 && avgEaseOffs <= 0.4 && avgStragglerRate <= 0.02 && avgPeakSplDb <= 43) {
    recommendedProfile = 'standard'
    advisory = `${window.length} consecutive spotless quiet moves show strong habituation; this mob can safely step from shy to standard.`
  }
  else if (window.length >= 3 && abortedCount === 0 && avgEaseOffs <= 1.0 && avgStragglerRate <= 0.05) {
    advisory = `${window.length} consecutive calm moves with minimal ease-offs; mob shows strong drone habituation.`
  }

  return {
    movesAnalysed: window.length,
    abortedCount,
    avgEaseOffs: Number(avgEaseOffs.toFixed(2)),
    avgPeakSplDb: Number(avgPeakSplDb.toFixed(1)),
    avgStragglerRate: Number(avgStragglerRate.toFixed(3)),
    recommendedProfile,
    advisory,
  }
}

/**
 * Check whether the mob is still inside its mandatory post-move rest period
 * from a recently completed or aborted move.
 */
async function restCooldownMinutesRemaining(herdId: number, now: Date): Promise<number> {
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

/** How many metres one unit of normalised space is worth. */
export function metresPerUnitFor(fromHectares: number, toHectares: number): number {
  const a = Number.isFinite(Number(fromHectares)) && Number(fromHectares) > 0 ? Number(fromHectares) : 0
  const b = Number.isFinite(Number(toHectares)) && Number(toHectares) > 0 ? Number(toHectares) : 0
  const hectares = Math.max(a + b, 0.5)
  return Math.sqrt(hectares * 10_000)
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

/**
 * Whether an emergency may take this live move's place: a routine proposal
 * nobody has answered. One a person has authorised is theirs to stop, and an
 * emergency already proposed is waiting for the same answer.
 */
export function yieldsToEmergency(move: { status?: unknown, reason?: unknown }): boolean {
  return move.status === 'planned' && !EMERGENCY_REASONS.has(String(move.reason ?? ''))
}

/**
 * Propose a move. Writes a row in `planned`, which lapses if nobody answers
 * it. Nothing else happens, except that an emergency lapses the routine
 * proposal it replaces.
 */
export async function planMove(request: PlanRequest, now = new Date()): Promise<MoveResult> {
  const reading = request.reading ?? await (async () => {
    const herd = await Herd.where('id', Number(request.herdId)).where('farm_id', request.farmId).first() as any
    return readDriveWeather(herd?.field_id, request.weather, now)
  })()
  await expireStaleMoves(request.farmId, now)
  let replaced: unknown
  const result = await withHoldingLock(request.farmId, () => reserveMove(request, reading, now, (row) => { replaced = row }))
  if (result.ok)
    emitMoveUpdated(replaced)
  return result
}

/** The weather was read for one block and the mob now stands on another. */
const MOB_LEFT_THE_READING = 'The mob changed block while its weather was being read. Try again.'

async function reserveMove(request: PlanRequest, reading: DriveReading, now: Date, onReplaced: (row: unknown) => void): Promise<MoveResult> {
  const { farmId, herdId, toFieldId } = request
  const reason = String(request.reason ?? 'rotation')

  if (!REASONS.has(reason))
    return { ok: false, status: 422, error: `Unknown reason: ${reason}.` }

  if (request.gate && (!Number.isFinite(request.gate.x) || !Number.isFinite(request.gate.y)))
    return { ok: false, status: 422, error: 'Gate coordinates must be finite numbers.' }

  const herd = await Herd.where('id', Number(herdId)).where('farm_id', farmId).first() as any
  if (!herd?.id)
    return { ok: false, status: 404, error: 'No such mob on this holding.' }

  const to = await Field.where('id', Number(toFieldId)).where('farm_id', farmId).first() as any
  if (!to?.id)
    return { ok: false, status: 404, error: 'No such block on this holding.' }

  const fromFieldId = Number(herd.field_id ?? 0)
  if (!fromFieldId)
    return { ok: false, status: 422, error: 'That mob is not recorded on a block, so there is nothing to move it from.' }

  if (fromFieldId === Number(to.id))
    return { ok: false, status: 422, error: 'That mob is already on that block.' }

  const from = await Field.where('id', fromFieldId).where('farm_id', farmId).first() as any
  if (!from?.id)
    return { ok: false, status: 422, error: 'The block that mob is on is not on this holding.' }

  const waiting = await HerdMove
    .where('herd_id', Number(herd.id))
    .whereIn('status', ['planned', 'authorised', 'flying'])
    .first() as any

  const replaced = waiting?.id && EMERGENCY_REASONS.has(reason) && yieldsToEmergency(waiting) ? waiting : null
  if (waiting?.id && !replaced)
    return { ok: false, status: 409, error: 'That mob already has a move planned or under way.' }

  // Enforce ops visit-gated approval for automated herding.
  const herdingApprovals = await FarmCapability
    .where('farm_id', farmId)
    .where('feature_slug', 'automated-herding')
    .get() as any[]

  if (!EMERGENCY_REASONS.has(reason)) {
    const restLeft = await restCooldownMinutesRemaining(Number(herd.id), now)
    if (restLeft > 0) {
      return {
        ok: false,
        status: 409,
        error: `This mob is still inside its mandatory rest period (${restLeft} minute(s) remaining).`,
      }
    }
  }

  if (reading.fieldId !== fromFieldId)
    return { ok: false, status: 409, error: MOB_LEFT_THE_READING }
  const weather = reading.weather
  const context = envelopeContextForHerd(herd, weather)
  const envelope = envelopeFor(herd.pressure_profile, context)
  // A plan is a proposal: authorising it reads the weather of that moment,
  // so a plan drawn up before dawn needs no reading yet. Weather
  // it does know to be unsafe still stops it.
  const preflight = assessPreflightWelfare(envelope, context, { requireReadings: false })
  if (!preflight.ok)
    return { ok: false, status: 422, error: preflight.blockReasons[0]!, warnings: preflight.warnings }

  const farmFields = await Field.where('farm_id', farmId).where('status', 'active').get() as any[]
  const byId = new Map(farmFields.map(f => [Number(f.id), f]))
  const otherHerds = await Herd.where('farm_id', farmId).whereIn('status', ['grazing', 'moving']).get() as any[]
  const blockedFields = new Set(otherHerds.filter(h => Number(h.id) !== Number(herd.id)).map(h => Number(h.field_id)))
  const links: GateLink[] = []
  for (const f of farmFields) {
    for (const g of parseGates(f.gates)) {
      if (byId.has(g.toFieldId))
        links.push({ fromFieldId: Number(f.id), toFieldId: g.toFieldId, gate: vec(g.x, g.y) })
    }
  }
  const path = request.gate ? null : shortestGatePath(fromFieldId, Number(to.id), links, blockedFields)
  if (!request.gate && !path)
    return { ok: false, status: 422, error: 'No confirmed gate route through unoccupied blocks.' }
  const hopFieldIds = path?.fieldIds ?? [fromFieldId, Number(to.id)]
  const routeFields = hopFieldIds.map(id => byId.get(id))
  if (routeFields.some(f => !f))
    return { ok: false, status: 422, error: 'All blocks must be active.' }
  const frame = routeFrame(routeFields)
  const rings = frame.fields.map(f => ring(f.boundary))
  if (rings.some(r => r.length < 3))
    return { ok: false, status: 422, error: 'Record boundaries for all traversed blocks.' }
  const persistedExclusions = parseExclusions(...frame.fields.map(f => f.exclusions))
  const head = Number(herd.head_count)
  const chainedHops = hopFieldIds.length - 1
  const surveyed = request.gate ? null : findSurveyedGate(frame.fields[0].gates, frame.fields[1].gates, fromFieldId, hopFieldIds[1]!)
  const gates: Vec[] = []
  for (let i = 0; i < chainedHops; i++) {
    const g = request.gate ? frame.gate(request.gate)
      : findSurveyedGate(frame.fields[i].gates, frame.fields[i + 1].gates, hopFieldIds[i]!, hopFieldIds[i + 1]!)
    if (!g)
      return { ok: false, status: 422, error: 'Every crossing needs a confirmed gate.' }
    gates.push(vec(g.x, g.y))
  }
  const metresPerUnit = frame.scale ?? Math.sqrt(Math.max(0.5, routeFields.reduce((sum, f) => sum + Number(f.hectares), 0)) * 10000)
  const corridor = chainedHops > 1
    ? planChainedCorridor(rings, gates, metresPerUnit, { exclusions: persistedExclusions, head })
    : planCorridor({ fromBlock: rings[0]!, toBlock: rings[1]!, gate: gates[0]!, metresPerUnit, exclusions: persistedExclusions, head })
  const planned = { corridor, gate: gates[0]!, gateAssumed: false, clearanceM: corridorClearanceM(corridor, persistedExclusions, metresPerUnit) }

  // Require holding-wide ops approval OR active approvals covering EVERY traversed block.
  if (!approvalsCoverAllBlocks(herdingApprovals, hopFieldIds))
    return { ok: false, status: 403, error: 'Automated herding requires active on-site ops approval covering all traversed blocks.' }

  if (planned.corridor.points.length < 2 || planned.gateAssumed || !(planned.clearanceM > 0))
    return { ok: false, status: 422, error: 'Confirm an unobstructed gate before reserving this route.' }
  const blocked = await checkRoute(farmId, herd, hopFieldIds, planned.corridor, now, { reason, replacesMoveId: replaced ? Number(replaced.id) : undefined })
  if (blocked)
    return { ok: false, status: 409, error: blocked }

  const clearanceText = Number.isFinite(planned.clearanceM)
    ? `, ${planned.clearanceM} m clear of the nearest hazard.`
    : ', with no recorded hazards along the corridor.'
  const summary = chainedHops > 1
    ? `Chained ${chainedHops}-gate route across ${hopFieldIds.length} blocks${clearanceText}`
    : planned.gateAssumed
      ? `Route assumes the gate is midway between the two blocks${clearanceText} Check it before authorising.`
      : `Route planned through the recorded gate${clearanceText}`

function isUniqueViolation(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  const code = (err as { code?: string })?.code ?? ''
  return code === 'SQLITE_CONSTRAINT_UNIQUE'
    || code === '23505'
    || code === 'ER_DUP_ENTRY'
    || /UNIQUE constraint failed|duplicate key value/i.test(msg)
}

  if (replaced) {
    const row = await lapseMove(replaced, now)
    if (!row)
      throw new MoveConflict('That mob already has a move planned or under way.')
    onReplaced(row)
  }

  let move: any
  try {
    move = await HerdMove.create({
      farm_id: farmId,
      herd_id: Number(herd.id),
      from_field_id: fromFieldId,
      to_field_id: Number(to.id),
      reason,
      status: 'planned',
      expires_at: expiryFrom(now, PROPOSAL_WINDOW_MINUTES),
      corridor: JSON.stringify({
        ...planned.corridor,
        gate: planned.gate,
        gateWidthM: surveyed?.widthM,
        assumed: planned.gateAssumed,
        hops: chainedHops,
        metresPerUnit,
        fieldPath: hopFieldIds,
        surveyRevision: surveyRevision(routeFields),
        clearanceM: Number.isFinite(planned.clearanceM) ? planned.clearanceM : null,
      }),
      exclusions: JSON.stringify(persistedExclusions),
      min_standoff_m: envelope.minStandoffM,
      max_mob_speed_ms: envelope.maxMobSpeedMs,
      max_drive_minutes: envelope.maxDriveMinutes,
      rest_after_minutes: envelope.restAfterMinutes,
      min_altitude_m: envelope.minAltitudeM,
      max_altitude_m: envelope.maxAltitudeM,
      max_distress_ratio: envelope.maxDistressRatio,
      max_received_spl_db: envelope.maxReceivedSplDb,
      max_drone_speed_ms: envelope.maxApproachSpeedMs,
      max_ease_offs: envelope.maxEaseOffs,
      envelope_snapshot: JSON.stringify(envelope),
      weather_snapshot: JSON.stringify(weather),
      head_before: head,
      fleet_mode: request.fleetMode === 'brace' ? 'brace' : 'single',
      summary,
    } as any)
  }
  catch (err) {
    // Thrown, so a replaced proposal is put back along with everything else.
    if (isUniqueViolation(err))
      throw new MoveConflict('That mob already has a move planned or under way.')
    throw err
  }

  return { ok: true, move: move as any, warnings: [...preflight.warnings, ...await emergencyWarnings(farmId, reason)] }
}

/**
 * The human act: freezes the complete welfare envelope onto the row and opens
 * an authorisation window across any holding owned by the caller.
 */
export async function authoriseMove(
  farmScope: FarmScope,
  moveId: number,
  userId: number,
  now = new Date(),
  weather?: WeatherConditions,
  /** As on `PlanRequest`: required from a caller that is already in a transaction. */
  reading?: DriveReading,
): Promise<MoveResult> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const found = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!found?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const judged = reading ?? await moveWeather(farmIds, moveId, weather, now)
  const result = await withHoldingLock(Number(found.farm_id), () => grantAuthorisation(Number(found.farm_id), moveId, userId, judged, now))
  if (result.ok)
    emitMoveUpdated(result.move)
  return result
}

/** The weather at the block a move's mob stands on, read before the write lock is taken. */
export async function moveWeather(farmScope: FarmScope, moveId: number, supplied?: WeatherConditions, now = new Date()): Promise<DriveReading> {
  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', normaliseFarmIds(farmScope)).first() as any
  const herd = move?.id ? await Herd.where('id', Number(move.herd_id)).where('farm_id', Number(move.farm_id)).first() as any : null
  return readDriveWeather(herd?.field_id, supplied, now)
}

async function grantAuthorisation(farmId: number, moveId: number, userId: number, reading: DriveReading, now: Date): Promise<MoveResult> {
  const move = await HerdMove.where('id', Number(moveId)).where('farm_id', farmId).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  if (move.status === 'planned' && hasExpired(move, now)) {
    await lapseMove(move, now)
    return { ok: false, status: 409, error: 'Nobody answered this proposal in time, so it has lapsed. Plan a fresh move.' }
  }

  const step = transition(String(move.status ?? ''), 'authorise')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const herd = await Herd.where('id', Number(move.herd_id)).where('farm_id', Number(move.farm_id)).first() as any

  const traversedBlocks = traversedBlocksFromMove(move)
  const herdingApprovals = await FarmCapability
    .where('farm_id', Number(move.farm_id))
    .where('feature_slug', 'automated-herding')
    .get() as any[]
  if (!approvalsCoverAllBlocks(herdingApprovals, traversedBlocks))
    return { ok: false, status: 403, error: 'Automated herding requires active on-site ops approval covering all traversed blocks before authorising moves.' }

  const blocked = await checkRoute(Number(move.farm_id), herd, traversedBlocks,
    traversedBlocks.length && typeof move.corridor === 'string' ? JSON.parse(move.corridor) : move.corridor, now, { reason: String(move.reason ?? ''), moveId })
  if (blocked)
    return { ok: false, status: 409, error: blocked }

  if (!EMERGENCY_REASONS.has(String(move.reason ?? ''))) {
    const restLeft = await restCooldownMinutesRemaining(Number(move.herd_id), now)
    if (restLeft > 0) {
      return {
        ok: false,
        status: 409,
        error: `This mob is still resting from its last move (${restLeft} minute(s) remaining before another drive may be authorised).`,
      }
    }
  }

  if (reading.fieldId !== Number(herd?.field_id))
    return { ok: false, status: 409, error: MOB_LEFT_THE_READING }
  const judgedWeather = reading.weather
  const context = envelopeContextForHerd(herd, judgedWeather)
  const envelope = envelopeFor(herd?.pressure_profile, context)
  const preflight = assessPreflightWelfare(envelope, context)
  if (!preflight.ok)
    return { ok: false, status: 422, error: preflight.blockReasons[0]!, warnings: preflight.warnings }

  const updatedRow = await db.updateTable('herd_moves')
    .set({
      status: step.status,
      authorised_by: userId,
      authorised_at: now.toISOString(),
      expires_at: expiryFrom(now),
      min_standoff_m: envelope.minStandoffM,
      max_mob_speed_ms: envelope.maxMobSpeedMs,
      max_drive_minutes: envelope.maxDriveMinutes,
      rest_after_minutes: envelope.restAfterMinutes,
      min_altitude_m: envelope.minAltitudeM,
      max_altitude_m: envelope.maxAltitudeM,
      max_distress_ratio: envelope.maxDistressRatio,
      max_received_spl_db: envelope.maxReceivedSplDb,
      max_drone_speed_ms: envelope.maxApproachSpeedMs,
      max_ease_offs: envelope.maxEaseOffs,
      envelope_snapshot: JSON.stringify(envelope),
      weather_snapshot: JSON.stringify({ ...judgedWeather, thi: preflight.thi }),
      head_before: Number(herd?.head_count ?? move.head_before ?? 0),
    })
    .where('id', '=', Number(move.id))
    .where('farm_id', '=', Number(move.farm_id))
    .where('status', '=', String(move.status))
    .returning(['id'])
    .executeTakeFirst()

  if (!updatedRow)
    return { ok: false, status: 409, error: 'Move state changed concurrently before authorisation completed.' }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  return { ok: true, move: updated as any, warnings: [...preflight.warnings, ...await emergencyWarnings(Number(move.farm_id), String(move.reason ?? ''))] }
}

/**
 * Transition an authorised move into `flying` at dispatch time, verifying the
 * human authorisation window has not lapsed.
 */
export async function startMove(
  farmScope: FarmScope,
  moveId: number,
  missionId?: number,
  now = new Date(),
  observations?: WeatherConditions,
): Promise<MoveResult> {
  const enteredAt = Date.now()
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  if (move.status === 'authorised' && hasExpired(move, now)) {
    // Announced as the sweep announces it, so its alert and webhooks fire.
    emitMoveUpdated(await lapseMove(move, now))
    return { ok: false, status: 409, error: 'This authorisation window has lapsed. Plan or authorise a fresh move.' }
  }

  const step = transition(String(move.status ?? ''), 'start')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const farmId = Number(move.farm_id)
  const started = await withHoldingLock(farmId, async () => {
    const ids = traversedBlocksFromMove(move)
    if (!ids.length)
      throw new MoveConflict('Replan with a complete block path.')
    const herd = await Herd.where('id', Number(move.herd_id)).where('farm_id', farmId).first() as any
    const approvals = await FarmCapability.where('farm_id', farmId).where('feature_slug', 'automated-herding').get() as any[]
    if (!approvalsCoverAllBlocks(approvals, ids))
      throw new MoveConflict('Active approval is required across the entire route.')
    const blocked = await checkRoute(farmId, herd, ids,
      ids.length && typeof move.corridor === 'string' ? JSON.parse(move.corridor) : move.corridor, now, { reason: String(move.reason ?? ''), moveId })
    if (blocked)
      throw new MoveConflict(blocked)
    if (Number(move.head_before) !== Number(herd.head_count))
      throw new MoveConflict('Head count changed after authorisation.')
    const weather = typeof move.weather_snapshot === 'string' ? JSON.parse(move.weather_snapshot) : move.weather_snapshot
    const launchWeather = { ...weather, ...Object.fromEntries(Object.entries(observations ?? {}).filter(([, value]) => value !== undefined)), localHour: civilHour(now) }
    const context = envelopeContextForHerd(herd, launchWeather)
    const envelope = envelopeFor(herd.pressure_profile, context)
    const welfare = assessPreflightWelfare(envelope, context)
    if (!welfare.ok)
      throw new MoveConflict(welfare.blockReasons[0]!)
    if (envelope.minStandoffM > move.min_standoff_m || envelope.maxMobSpeedMs < move.max_mob_speed_ms
      || envelope.maxDriveMinutes < move.max_drive_minutes || envelope.maxReceivedSplDb < move.max_received_spl_db)
      throw new MoveConflict('Welfare limits tightened. Reauthorise the route.')
    const linked = missionId ?? move.mission_id
    if (linked != null) {
      if (move.mission_id && linked !== move.mission_id)
        throw new MoveConflict('A different mission is already assigned.')
      const mission = await Mission.where('id', linked).where('farm_id', farmId).first() as any
      const assigned = await HerdMove.where('mission_id', linked).where('id', '!=', moveId).first()
      if (assigned || !mission || mission.purpose !== 'automated-herding' || !ids.includes(Number(mission.field_id)))
        throw new MoveConflict('Select an unassigned herding mission on this route.')
      const claimed = await db.updateTable('missions').set({ status: 'flying' }).where('id', '=', linked)
        .where('farm_id', '=', farmId).where('status', '=', 'scheduled').returning(['id']).executeTakeFirst()
      if (!claimed)
        throw new MoveConflict('The mission is no longer scheduled.')
    }
    const launch = new Date(now.getTime() + Math.max(0, Date.now() - enteredAt)).toISOString()
    const startedRow = await db.updateTable('herd_moves')
      .set({ status: step.status, mission_id: linked ?? null, started_at: launch, weather_snapshot: JSON.stringify(launchWeather) })
      .where('id', '=', moveId).where('farm_id', '=', farmId).where('status', '=', 'authorised')
      .where('expires_at', '>', launch).returning(['id']).executeTakeFirst()
    if (!startedRow)
      throw new MoveConflict('Authorisation expired or changed before launch.')
    const moved = await db.updateTable('herds').set({ status: 'moving' })
      .where('id', '=', Number(move.herd_id)).where('farm_id', '=', farmId)
      .where('field_id', '=', ids[0]!).where('head_count', '=', Number(move.head_before))
      .where('status', '=', 'grazing').returning(['id']).executeTakeFirst()
    if (!moved)
      throw new MoveConflict('Herd changed before launch.')
    return { ok: true }
  })
  if (!started.ok)
    return started

  const updated = await HerdMove.where('id', Number(move.id)).first()
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any }
}

/**
 * Complete a flying move, write the full welfare audit outcome, relocate the
 * herd onto `to_field_id`, and feed observed flight-zone & habituation
 * calibration back onto the `Herd` record.
 */
export async function completeMove(
  farmScope: FarmScope,
  moveId: number,
  outcome: CompleteMoveOutcome,
  now = new Date(),
): Promise<MoveResult> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'finish')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const { headAfter, stragglers, driveMinutes, peakMobSpeedMs, closestApproachM,
    peakAltitudeM, peakDistress, peakReceivedSplDb, easeOffs, speakerCues, observedFlightZoneM,
    batteryEndPct, reliefSwaps } = outcome
  if (!Number.isSafeInteger(headAfter) || !Number.isSafeInteger(stragglers) || headAfter < 0 || stragglers < 0
    || headAfter + stragglers !== Number(move.head_before) || Number(move.head_before) <= 0)
    return { ok: false, status: 422, error: 'Whole arrivals and missing animals must add up to the departure count.' }
  if (![driveMinutes, peakMobSpeedMs, closestApproachM, peakAltitudeM, peakReceivedSplDb].every(v => Number.isFinite(v) && Number(v) > 0)
    || peakDistress == null || !Number.isFinite(peakDistress) || peakDistress < 0 || peakDistress > 1
    || easeOffs == null || !Number.isSafeInteger(easeOffs) || easeOffs < 0
    || [speakerCues, reliefSwaps].some(v => v != null && (!Number.isSafeInteger(v) || v < 0))
    || (batteryEndPct != null && (!Number.isFinite(batteryEndPct) || batteryEndPct < 0 || batteryEndPct > 100))
    || (observedFlightZoneM != null && (!Number.isFinite(observedFlightZoneM) || observedFlightZoneM < 0)))
    return { ok: false, status: 422, error: 'Supply valid duration, speed, standoff, altitude, sound, distress and ease-off observations.' }
  const pending = stragglers > 0
  const scored = scoreMoveOutcome({
    status: 'complete',
    headBefore: Number(move.head_before ?? headAfter ?? 1),
    headAfter,
    stragglers,
    closestApproachM,
    peakMobSpeedMs,
    peakReceivedSplDb: peakReceivedSplDb!,
    peakAltitudeM: peakAltitudeM!,
    peakDistress,
    easeOffs,
    driveMinutes,
    envelope: {
      minStandoffM: Number(move.min_standoff_m ?? 25),
      maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 1.6),
      maxReceivedSplDb: Number(move.max_received_spl_db ?? 52),
      maxAltitudeM: Number(move.max_altitude_m ?? 110),
      maxDriveMinutes: Number(move.max_drive_minutes ?? 20),
    },
  })

  const herd = await Herd.where('id', Number(move.herd_id)).where('farm_id', Number(move.farm_id)).first() as any

  const doComplete = async (runner: typeof db) => {
    const completedRow = await runner.updateTable('herd_moves')
      .set({
        status: pending ? 'aborted' : step.status,
        abort_reason: pending ? 'animals_missing' satisfies SystemAbortReason : null,
        peak_mob_speed_ms: peakMobSpeedMs,
        drive_minutes: driveMinutes,
        closest_approach_m: closestApproachM,
        peak_altitude_m: peakAltitudeM,
        peak_distress: peakDistress,
        peak_received_spl_db: peakReceivedSplDb,
        ease_offs: easeOffs,
        speaker_cues: speakerCues ?? null,
        observed_flight_zone_m: observedFlightZoneM ?? null,
        head_after: headAfter,
        head_stragglers: stragglers,
        stockmanship_score: pending ? null : scored.stockmanshipScore,
        score_breakdown: pending ? null : JSON.stringify(scored.scoreBreakdown),
        battery_end_pct: batteryEndPct ?? null,
        relief_swaps: reliefSwaps ?? null,
        completed_at: now.toISOString(),
        summary: outcome.summary ? outcome.summary.slice(0, 600) : String(move.summary ?? ''),
      })
      .where('id', '=', Number(move.id))
      .where('farm_id', '=', Number(move.farm_id))
      .where('status', '=', String(move.status))
      .returning(['id'])
      .executeTakeFirst()

    if (!completedRow)
      return null

    // Closed-loop learning on the Herd row inside the same transaction.
    if (!herd?.id || herd.status !== 'moving' || Number(herd.head_count) !== Number(move.head_before))
      throw new MoveConflict('The herd needs manual reconciliation.')
    await finishMission(runner, move, pending)
    if (pending) {
      await holdForReconciliation(runner, move)
    }
    else {
      const prevZone = Number(herd.observed_flight_zone_m ?? 0)
      const nextZone = observedFlightZoneM != null && observedFlightZoneM > 0
        ? (prevZone > 0 ? Math.round(prevZone * 0.7 + observedFlightZoneM * 0.3) : Math.round(observedFlightZoneM))
        : prevZone

      const wasCalm = scored.tierSchGCompliant && easeOffs <= 2 && peakDistress < 0.7
      const hadSevereDistress = easeOffs >= 4 || peakDistress >= 0.85
      const prevCalm = Number(herd.calm_moves_completed ?? 0)
      const calmCount = hadSevereDistress ? 0 : prevCalm + (wasCalm ? 1 : 0)
      const habituated = Boolean(herd.drone_habituated) || calmCount >= 3

      const relocated = await runner.updateTable('herds')
        .set({
          field_id: Number(move.to_field_id),
          status: 'grazing',
          head_count: headAfter,
          observed_flight_zone_m: nextZone,
          calm_moves_completed: calmCount,
          drone_habituated: habituated,
        })
        .where('id', '=', Number(herd.id))
        .where('farm_id', '=', Number(move.farm_id))
        .where('status', '=', 'moving').where('head_count', '=', headAfter)
        .returning(['id']).executeTakeFirst()
      if (!relocated)
        throw new MoveConflict('Herd changed during completion.')
    }

    return completedRow
  }

  // A conflict found inside the transaction says what changed; keep its reason.
  let conflict = 'Move state changed concurrently before completion.'
  const completedRow = await db.transaction(() => doComplete(db), sqliteWriteOptions()).catch((error: unknown) => {
    if (error instanceof MoveConflict) {
      conflict = error.message
      return null
    }
    throw error
  })
  if (!completedRow)
    return { ok: false, status: 409, error: conflict }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any }
}

/** Stop a move, from either side of the launch, preserving any flight telemetry. */
export async function abortMove(
  farmScope: FarmScope,
  moveId: number,
  reason: string,
  now = new Date(),
  telemetry?: AbortMoveTelemetry,
): Promise<MoveResult> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'abort')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const patch: Record<string, unknown> = {
    status: step.status,
    abort_reason: reason.slice(0, 300) || 'stopped_manually' satisfies SystemAbortReason,
    completed_at: now.toISOString(),
  }

  if (telemetry) {
    const pos = (v: number | undefined): number | undefined =>
      v != null && Number.isFinite(v) && v >= 0 ? v : undefined
    if (pos(telemetry.peakMobSpeedMs) !== undefined)
      patch.peak_mob_speed_ms = pos(telemetry.peakMobSpeedMs)
    if (pos(telemetry.driveMinutes) !== undefined)
      patch.drive_minutes = pos(telemetry.driveMinutes)
    if (pos(telemetry.closestApproachM) !== undefined)
      patch.closest_approach_m = pos(telemetry.closestApproachM)
    if (pos(telemetry.peakAltitudeM) !== undefined)
      patch.peak_altitude_m = pos(telemetry.peakAltitudeM)
    if (pos(telemetry.peakDistress) !== undefined)
      patch.peak_distress = Math.min(1, pos(telemetry.peakDistress)!)
    if (pos(telemetry.peakReceivedSplDb) !== undefined)
      patch.peak_received_spl_db = pos(telemetry.peakReceivedSplDb)
    if (pos(telemetry.easeOffs) !== undefined)
      patch.ease_offs = Math.floor(pos(telemetry.easeOffs)!)
    if (pos(telemetry.speakerCues) !== undefined)
      patch.speaker_cues = Math.floor(pos(telemetry.speakerCues)!)
    if (pos(telemetry.observedFlightZoneM) !== undefined)
      patch.observed_flight_zone_m = pos(telemetry.observedFlightZoneM)
    if (pos(telemetry.stragglers) !== undefined)
      patch.head_stragglers = Math.floor(pos(telemetry.stragglers)!)
    if (pos(telemetry.batteryEndPct) !== undefined)
      patch.battery_end_pct = Math.min(100, Math.round(pos(telemetry.batteryEndPct)!))
    if (pos(telemetry.reliefSwaps) !== undefined)
      patch.relief_swaps = Math.floor(pos(telemetry.reliefSwaps)!)

  }
  // Unknown readings remain unknown. A stop is never a scored completion.
  for (const key of STOP_CLEARS)
    patch[key] ??= null
  patch.updated_at = now.toISOString()

  const runAbort = async (trx: any) => {
    const updater = trx && typeof trx.updateTable === 'function' ? trx : db
    const abortedRow = await updater.updateTable('herd_moves')
      .set(patch as any)
      .where('id', '=', Number(move.id))
      .where('farm_id', '=', Number(move.farm_id))
      .where('status', '=', String(move.status))
      .returning(['id'])
      .executeTakeFirst()

    if (!abortedRow)
      return false

    if (String(move.status) === 'flying') {
      await holdForReconciliation(updater, move)
      await finishMission(updater, move, true)
    }
    return true
  }

  let conflict = 'Move state changed concurrently before abort.'
  const abortedOk = await db.transaction(() => runAbort(db), sqliteWriteOptions()).catch((error: unknown) => {
    if (error instanceof MoveConflict) {
      conflict = error.message
      return false
    }
    throw error
  })
  if (!abortedOk)
    return { ok: false, status: 409, error: conflict }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any }
}

/** Reject a proposal without ever authorising it. */
async function finishMission(runner: typeof db, move: any, failed: boolean) {
  if (!move.mission_id)
    return
  const mission = await runner.updateTable('missions')
    .set({ status: failed ? 'failed' : 'complete', flown_at: move.started_at, updated_at: new Date().toISOString() })
    .where('id', '=', Number(move.mission_id)).where('farm_id', '=', Number(move.farm_id))
    .where('status', '=', 'flying').returning(['id']).executeTakeFirst()
  if (!mission)
    throw new MoveConflict('The linked flight changed.')
}

// A moving herd without a known field retains its route reservation.
// from_field_id remains the last confirmed location until a physical recount.
async function holdForReconciliation(runner: typeof db, move: any) {
  const held = await runner.updateTable('herds').set({ field_id: null })
    .where('id', '=', Number(move.herd_id)).where('farm_id', '=', Number(move.farm_id))
    .where('status', '=', 'moving').returning(['id']).executeTakeFirst()
  if (!held)
    throw new MoveConflict('Herd changed before the stop.')
}

export async function reconcileMove(scope: FarmScope, moveId: number, fieldId: number, count: number, userId: number): Promise<MoveResult> {
  const move = await HerdMove.where('id', moveId).whereIn('farm_id', normaliseFarmIds(scope)).first() as any
  if (!move?.id || move.status !== 'aborted' || !move.started_at)
    return { ok: false, status: 409, error: 'Only an interrupted drive can be reconciled.' }
  const farmId = Number(move.farm_id)
  return withHoldingLock(farmId, async () => {
    const latest = await HerdMove.where('herd_id', Number(move.herd_id)).where('farm_id', farmId).orderByDesc('id').first()
    const field = await Field.where('id', fieldId).where('farm_id', farmId).where('status', 'active').first()
    const headBefore = Number(move.head_before)
    // Animals can go missing in a broken-off drive: the recount may be lower
    // than the head that set out, never higher, and the loss is recorded. It
    // is measured against that head alone: somebody may already have corrected
    // the herd's own count, and the count just made replaces it.
    if (!field || Number(latest?.id) !== moveId || !Number.isSafeInteger(count) || count <= 0 || count > headBefore)
      throw new MoveConflict(`Confirm the latest drive, an active field and a head count between 1 and ${headBefore}.`)
    const herd = await db.updateTable('herds').set({ field_id: fieldId, status: 'grazing', head_count: count })
      .where('id', '=', Number(move.herd_id)).where('farm_id', '=', farmId).where('status', '=', 'moving')
      .where('field_id', 'is', null).returning(['id']).executeTakeFirst()
    if (!herd)
      throw new MoveConflict('Herd is no longer awaiting reconciliation.')
    const missing = headBefore - count
    const summary = `${move.summary ?? ''}
Recount by user ${userId} at ${new Date().toISOString()}: ${count} of ${headBefore} on block ${fieldId}${missing > 0 ? `, ${missing} missing` : ''}.`
    await db.updateTable('herd_moves').set({ summary }).where('id', '=', moveId).where('farm_id', '=', farmId).execute()
    return { ok: true, move: { id: moveId, fieldId, count, missing, summary } }
  })
}

export async function rejectMove(farmScope: FarmScope, moveId: number, reason: string): Promise<MoveResult> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'reject')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const rejectedRow = await db.updateTable('herd_moves')
    .set({
      status: step.status,
      summary: reason.slice(0, 600) || String(move.summary ?? ''),
    } as any)
    .where('id', '=', Number(move.id))
    .where('farm_id', '=', Number(move.farm_id))
    .where('status', '=', String(move.status))
    .returning(['id'])
    .executeTakeFirst()

  if (!rejectedRow)
    return { ok: false, status: 409, error: 'Move state changed concurrently before rejection.' }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any }
}

/** Expire one move that is still in the state it was read in. */
async function lapseMove(move: { id?: unknown, status?: unknown }, now: Date) {
  return db.updateTable('herd_moves')
    .set({ status: transition(String(move.status ?? ''), 'expire').status, updated_at: now.toISOString() })
    .where('id', '=', Number(move.id))
    .where('status', '=', String(move.status))
    .returning(['id', 'farm_id', 'herd_id', 'status'])
    .executeTakeFirst()
}

/** Lapse the proposals nobody answered and the authorisations nobody acted on, directly in SQL (chunked to stay below SQLite's 999-param limit). */
export async function expireStaleMoves(farmScope: FarmScope, now = new Date()): Promise<number> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return 0

  const nowIso = now.toISOString()
  let totalExpired = 0
  const CHUNK_SIZE = 200

  for (let i = 0; i < farmIds.length; i += CHUNK_SIZE) {
    const chunk = farmIds.slice(i, i + CHUNK_SIZE)
    const updatedRows = await db.updateTable('herd_moves')
      .set({ status: 'expired', updated_at: nowIso })
      .where('farm_id', 'in', chunk)
      .where('status', 'in', ['planned', 'authorised'])
      .where('expires_at', 'is not', null)
      .where('expires_at', '>', '')
      .where('expires_at', '<=', nowIso)
      .returning(['id', 'farm_id', 'herd_id', 'status'])
      .execute()
    totalExpired += updatedRows.length
    for (const row of updatedRows)
      emitMoveUpdated(row)
  }

  return totalExpired
}

/**
 * The moves across owned holding(s), newest first, with the blocks resolved to
 * names and the full welfare envelope and acoustic/flight outcome attached.
 */
/**
 * Render a lightweight inline SVG preview of a planned farm move corridor,
 * gate point, and exclusion polygons for the dashboard authorisation card.
 */
export function renderMovePreviewSvg(
  rawCorridor: unknown,
  rawExclusions: unknown,
  fromName: string,
  toName: string,
): string {
  let pts: [number, number][] = [[0.22, 0.5], [0.5, 0.5], [0.78, 0.5]]
  let gate: { x: number, y: number } | null = { x: 0.5, y: 0.5 }
  let excl: Ring[] = []
  try {
    const parsed = typeof rawCorridor === 'string' && rawCorridor ? JSON.parse(rawCorridor) : null
    if (Array.isArray(parsed?.points) && parsed.points.length >= 2)
      pts = parsed.points
    if (parsed?.gate && typeof parsed.gate.x === 'number' && typeof parsed.gate.y === 'number')
      gate = parsed.gate
  }
  catch {}
  try {
    const parsed = typeof rawExclusions === 'string' && rawExclusions ? JSON.parse(rawExclusions) : null
    if (Array.isArray(parsed))
      excl = parsed
  }
  catch {}

  const w = 320
  const h = 96
  const xOf = (x: number) => (14 + Math.max(0, Math.min(1, x)) * (w - 28)).toFixed(1)
  const yOf = (y: number) => (14 + Math.max(0, Math.min(1, y)) * (h - 28)).toFixed(1)
  const line = pts.map(([x, y]) => `${xOf(x)},${yOf(y)}`).join(' ')
  const exclPolys = excl
    .filter(ring => Array.isArray(ring) && ring.length >= 3)
    .map(ring => `<polygon class="td-zone" points="${ring.map(([x, y]) => `${xOf(x)},${yOf(y)}`).join(' ')}"/>`)
    .join('')
  const label = `${fromName || 'Origin'} to ${toName || 'Destination'}`

  return [
    `<svg class="mt-2.5 max-w-[360px] tech-diagram" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeMarkup(label)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${escapeMarkup(label)}</title>`,
    `<rect class="td-map-plate" x="2" y="2" width="${w - 4}" height="${h - 4}" rx="6"/>`,
    exclPolys,
    `<polyline points="${line}" fill="none" class="td-flight"/>`,
    `<circle class="td-waypoint" cx="${xOf(pts[0]![0])}" cy="${yOf(pts[0]![1])}" r="3.5"/>`,
    `<circle class="td-waypoint" cx="${xOf(pts[pts.length - 1]![0])}" cy="${yOf(pts[pts.length - 1]![1])}" r="3.5"/>`,
    gate ? `<circle class="td-drone" cx="${xOf(gate.x)}" cy="${yOf(gate.y)}" r="4.2"/>` : '',
    `<text class="td-label-muted" x="14" y="${h - 6}">${escapeMarkup(fromName || 'From')}</text>`,
    `<text class="td-label-muted" x="${w - 14}" y="${h - 6}" text-anchor="end">${escapeMarkup(toName || 'To')}</text>`,
    '</svg>',
  ].join('')
}

function moveRoute(raw: unknown): MoveRoute | null {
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

const EXPORT_PAGE = 500

/** Every move on the holding, newest first, read a page at a time: for exports, which must be complete. */
export async function everyMoveFor(farmScope: FarmScope, now = new Date()): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let beforeId: number | undefined
  for (;;) {
    const page = await movesFor(farmScope, now, EXPORT_PAGE, beforeId)
    rows.push(...page)
    if (page.length < EXPORT_PAGE)
      return rows
    beforeId = Number(page[page.length - 1]!.id)
  }
}

/**
 * Every move row on one holding, newest first, read a page at a time and left
 * as stored. The pasture register reads this: it needs the dates and field ids
 * as recorded, not the dashboard's rendering of them, and it must list every
 * move the holding has made, however many.
 */
export async function everyMoveRowFor(farmId: number): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  let beforeId: number | undefined
  for (;;) {
    let query = HerdMove.where('farm_id', farmId)
    if (beforeId !== undefined)
      query = query.where('id', '<', beforeId)
    const page = await query.orderByDesc('id').limit(EXPORT_PAGE).get() as any[]
    rows.push(...page)
    if (page.length < EXPORT_PAGE)
      return rows
    beforeId = Number(page[page.length - 1]!.id)
  }
}

/**
 * The holding's moves, newest first and bounded; `beforeId` reads the page
 * after one that ended at that id.
 */
export async function movesFor(farmScope: FarmScope, now = new Date(), limit = 200, beforeId?: number): Promise<Record<string, unknown>[]> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return []

  await expireStaleMoves(farmIds, now)

  const cappedLimit = Math.min(10_000, Math.max(1, Math.floor(Number(limit) || 200)))
  let query = HerdMove.whereIn('farm_id', farmIds)
  if (beforeId !== undefined)
    query = query.where('id', '<', beforeId)
  const moves = await query.orderByDesc('id').limit(cappedLimit).get() as any[]
  if (moves.length === 0)
    return []

  const fields = await Field.whereIn('farm_id', farmIds).get() as any[]
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))
  const fieldsById = new Map(fields.map(field => [Number(field.id), field]))

  const herds = await Herd.whereIn('farm_id', farmIds).get() as any[]
  const mobs = new Map(herds.map(herd => [Number(herd.id), String(herd.name ?? '')]))
  const mobMeta = new Map(herds.map(herd => [Number(herd.id), {
    species: String(herd.species ?? 'cattle'),
    profile: String(herd.pressure_profile ?? 'standard'),
    head: Number(herd.head_count ?? 40),
  }]))

  const parseBreakdown = (raw: unknown): Record<string, number> | null => {
    if (!raw || typeof raw !== 'string')
      return null
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0 ? parsed : null
    }
    catch {
      return null
    }
  }

  return moves.map((move) => {
    const meta = mobMeta.get(Number(move.herd_id))
    return {
      id: Number(move.id),
      herdId: Number(move.herd_id),
      herd: mobs.get(Number(move.herd_id)) ?? '',
      species: meta?.species ?? 'cattle',
      profile: meta?.profile ?? 'standard',
      head: Number(move.head_before ?? meta?.head ?? 0),
      fleetMode: String(move.fleet_mode ?? 'single') === 'brace' ? 'brace' : 'single',
      from: names.get(Number(move.from_field_id)) ?? '',
      to: names.get(Number(move.to_field_id)) ?? '',
      toFieldId: Number(move.to_field_id),
      previewSvg: renderMovePreviewSvg(
        move.corridor,
        move.exclusions,
        names.get(Number(move.from_field_id)) ?? '',
        names.get(Number(move.to_field_id)) ?? '',
      ),
      reason: String(move.reason ?? ''),
      status: String(move.status ?? ''),
      summary: String(move.summary ?? ''),
      route: moveRoute(move.corridor),
      geoExportable: geoExportable(move.corridor, fieldsById),
      abortReason: String(move.abort_reason ?? ''),
      stockmanshipScore: move.status === 'complete' && move.score_breakdown ? move.stockmanship_score : null,
      scoreBreakdown: parseBreakdown(move.score_breakdown) ?? null,
      envelope: {
        minStandoffM: Number(move.min_standoff_m ?? 0),
        maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 0),
        maxDriveMinutes: Number(move.max_drive_minutes ?? 0),
        restAfterMinutes: Number(move.rest_after_minutes ?? 0),
        minAltitudeM: Number(move.min_altitude_m ?? 0),
        maxAltitudeM: Number(move.max_altitude_m ?? 0),
        maxDistressRatio: Number(move.max_distress_ratio ?? 0),
        maxReceivedSplDb: Number(move.max_received_spl_db ?? 0),
        maxDroneSpeedMs: Number(move.max_drone_speed_ms ?? 0),
        maxEaseOffs: Number(move.max_ease_offs ?? 0),
      },
      outcome: {
        peakMobSpeedMs: Number(move.peak_mob_speed_ms ?? 0),
        driveMinutes: Number(move.drive_minutes ?? 0),
        closestApproachM: Number(move.closest_approach_m ?? 0),
        peakAltitudeM: Number(move.peak_altitude_m ?? 0),
        peakDistress: Number(move.peak_distress ?? 0),
        peakReceivedSplDb: Number(move.peak_received_spl_db ?? 0),
        easeOffs: Number(move.ease_offs ?? 0),
        speakerCues: Number(move.speaker_cues ?? 0),
        observedFlightZoneM: Number(move.observed_flight_zone_m ?? 0),
        headBefore: Number(move.head_before ?? 0),
        headAfter: Number(move.head_after ?? 0),
        stragglers: Number(move.head_stragglers ?? 0),
        batteryEndPct: Number(move.battery_end_pct ?? 100),
        reliefSwaps: Number(move.relief_swaps ?? 0),
      },
      authorisedAt: String(move.authorised_at ?? ''),
      expiresAt: String(move.expires_at ?? ''),
      startedAt: String(move.started_at ?? ''),
      completedAt: String(move.completed_at ?? ''),
    }
  })
}

/**
 * Build a regulator-ready TierSchG §3 compliance audit bundle for a single
 * farm-scoped move row.
 */
export async function auditMoveRecord(
  farmScope: FarmScope,
  moveId: number,
): Promise<{ ok: true, audit: Record<string, unknown> } | { ok: false, status: number, error: string }> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const herd = await Herd.where('id', Number(move.herd_id)).first() as any
  const fromField = await Field.where('id', Number(move.from_field_id)).first() as any
  const toField = await Field.where('id', Number(move.to_field_id)).first() as any

  // Where the route lies on the ground, when its blocks were surveyed.
  const geo = await moveGeoPath(move)

  const envelope = {
    minStandoffM: Number(move.min_standoff_m ?? 25),
    maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 1.6),
    maxDriveMinutes: Number(move.max_drive_minutes ?? 20),
    restAfterMinutes: Number(move.rest_after_minutes ?? 120),
    minAltitudeM: Number(move.min_altitude_m ?? 20),
    maxAltitudeM: Number(move.max_altitude_m ?? 110),
    maxDistressRatio: Number(move.max_distress_ratio ?? 0.08),
    maxReceivedSplDb: Number(move.max_received_spl_db ?? 52),
    maxDroneSpeedMs: Number(move.max_drone_speed_ms ?? 1.6),
    maxEaseOffs: Number(move.max_ease_offs ?? 5),
  }

  const scored = move.status === 'complete' && move.score_breakdown && move.stockmanship_score != null ? scoreMoveOutcome({
    status: String(move.status ?? ''),
    headBefore: Number(move.head_before ?? herd?.head_count ?? 1),
    headAfter: Number(move.head_after ?? 0),
    stragglers: Number(move.head_stragglers ?? 0),
    closestApproachM: Number(move.closest_approach_m ?? 0),
    peakMobSpeedMs: Number(move.peak_mob_speed_ms ?? 0),
    peakReceivedSplDb: Number(move.peak_received_spl_db ?? 0),
    peakAltitudeM: Number(move.peak_altitude_m ?? 0),
    peakDistress: Number(move.peak_distress ?? 0),
    easeOffs: Number(move.ease_offs ?? 0),
    driveMinutes: Number(move.drive_minutes ?? 0),
    envelope,
  }) : null

  let corridorPoints: [number, number][] = []
  let exclusionRings: Ring[] = []
  try {
    const parsedCorridor = typeof move.corridor === 'string' && move.corridor ? JSON.parse(move.corridor) : null
    if (Array.isArray(parsedCorridor?.points))
      corridorPoints = parsedCorridor.points
  }
  catch {}
  try {
    const parsedExclusions = typeof move.exclusions === 'string' && move.exclusions ? JSON.parse(move.exclusions) : null
    if (Array.isArray(parsedExclusions))
      exclusionRings = parsedExclusions
  }
  catch {}

  return {
    ok: true,
    audit: {
      schema: 'openfarming.herding.move-audit.v1',
      moveId: Number(move.id),
      status: String(move.status ?? ''),
      reason: String(move.reason ?? ''),
      fleetMode: String(move.fleet_mode ?? 'single'),
      herd: {
        id: Number(move.herd_id),
        name: String(herd?.name ?? ''),
        species: String(herd?.species ?? 'cattle'),
        profile: String(herd?.pressure_profile ?? 'standard'),
      },
      route: {
        from: String(fromField?.name ?? ''),
        to: String(toField?.name ?? ''),
        corridorPoints,
        exclusions: exclusionRings,
        geo,
      },
      authorisation: {
        authorisedBy: move.authorised_by ? Number(move.authorised_by) : null,
        authorisedAt: String(move.authorised_at ?? ''),
        expiresAt: String(move.expires_at ?? ''),
        startedAt: String(move.started_at ?? ''),
        completedAt: String(move.completed_at ?? ''),
      },
      tierSchGCompliant: scored?.tierSchGCompliant ?? null,
      stockmanshipScore: scored ? Number(move.stockmanship_score) : null,
      scoreBreakdown: scored?.scoreBreakdown ?? null,
      acousticHeadroomDb: scored?.acousticHeadroomDb ?? null,
      envelope,
      outcome: {
        headBefore: Number(move.head_before ?? 0),
        headAfter: Number(move.head_after ?? 0),
        stragglers: Number(move.head_stragglers ?? 0),
        closestApproachM: Number(move.closest_approach_m ?? 0),
        peakMobSpeedMs: Number(move.peak_mob_speed_ms ?? 0),
        peakReceivedSplDb: Number(move.peak_received_spl_db ?? 0),
        peakAltitudeM: Number(move.peak_altitude_m ?? 0),
        peakDistress: Number(move.peak_distress ?? 0),
        easeOffs: Number(move.ease_offs ?? 0),
        speakerCues: Number(move.speaker_cues ?? 0),
        observedFlightZoneM: Number(move.observed_flight_zone_m ?? 0),
        driveMinutes: Number(move.drive_minutes ?? 0),
        batteryEndPct: Number(move.battery_end_pct ?? 100),
        reliefSwaps: Number(move.relief_swaps ?? 0),
        abortReason: String(move.abort_reason ?? ''),
      },
      complianceChecks: scored?.checks ?? null,
      summary: String(move.summary ?? ''),
    },
  }
}

export type { MoveAction }
