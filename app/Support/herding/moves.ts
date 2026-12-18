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
import { db } from '@stacksjs/database'
import { dispatch } from '@stacksjs/events'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import Herd from '../../Models/Herd'
import HerdMove from '../../Models/HerdMove'
import Mission from '../../Models/Mission'
import { checkFieldEntryClearance } from '../agronomy/phi-rei-lockout'
import { assessPreflightWelfare, envelopeFor } from './envelope'
import { ringCentroid, vec } from './geometry'
import { corridorClearanceM, planChainedCorridor, planCorridor, shortestGatePath } from './planner'
import { expiryFrom, hasExpired, transition } from './state'
import { scoreMoveOutcome } from './welfare-report'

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
  if (approvals.some(row => row.field_id == null))
    return true
  const approvedFields = new Set(
    approvals
      .map(row => Number(row.field_id))
      .filter(id => Number.isSafeInteger(id) && id > 0),
  )
  return blockIds.length > 0 && blockIds.every(id => approvedFields.has(id))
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
  const fallback = [Number(move.from_field_id), Number(move.to_field_id)].filter(id => Number.isSafeInteger(id) && id > 0)
  try {
    const parsed = typeof move.corridor === 'string' ? JSON.parse(move.corridor) : move.corridor
    if (Array.isArray(parsed?.fieldPath) && parsed.fieldPath.length >= 2) {
      const ids = parsed.fieldPath.map(Number).filter((id: number) => Number.isSafeInteger(id) && id > 0)
      if (ids.length >= 2)
        return ids
    }
  }
  catch {}
  return fallback
}

function emitMoveUpdated(move: any): void {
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
  /** Aircraft coordination mode (`single` or cooperative 2-drone `brace`). */
  fleetMode?: 'single' | 'brace'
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
  const recent = await HerdMove
    .where('herd_id', herdId)
    .whereIn('status', ['complete', 'aborted'])
    .orderByDesc('id')
    .first() as any

  if (!recent?.completed_at)
    return 0

  const finishedAt = new Date(String(recent.completed_at)).getTime()
  const restMinutes = Number(recent.rest_after_minutes ?? 120)
  const validRest = Number.isFinite(restMinutes) && restMinutes > 0 ? restMinutes : 120
  if (!Number.isFinite(finishedAt))
    return 0

  const remainingMs = finishedAt + validRest * 60_000 - now.getTime()
  return remainingMs > 0 ? Math.ceil(remainingMs / 60_000) : 0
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
 * Propose a move. Writes a row in `planned` and nothing else happens.
 */
export async function planMove(request: PlanRequest, now = new Date()): Promise<MoveResult> {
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

  if (waiting?.id)
    return { ok: false, status: 409, error: 'That mob already has a move planned or under way.' }

  // Enforce ops visit-gated approval for automated herding.
  const herdingApprovals = await FarmCapability
    .where('farm_id', farmId)
    .where('feature_slug', 'automated-herding')
    .where('status', 'active')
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

  const context = envelopeContextForHerd(herd, request.weather)
  const envelope = envelopeFor(herd.pressure_profile, context)
  const preflight = assessPreflightWelfare(envelope, context)
  if (!preflight.ok)
    return { ok: false, status: 422, error: preflight.blockReasons[0]!, warnings: preflight.warnings }

  const exclusions = parseExclusions(from.exclusions, to.exclusions)
  let persistedExclusions = exclusions
  const surveyed = request.gate
    ? null
    : findSurveyedGate(from.gates, to.gates, fromFieldId, Number(to.id))
  const gate = request.gate ?? (surveyed ? vec(surveyed.x, surveyed.y) : undefined)

  const head = Number(herd.head_count ?? 0)
  const metresPerUnit = metresPerUnitFor(Number(from.hectares ?? 0), Number(to.hectares ?? 0))

  // If no explicit or direct surveyed gate exists between `from` and `to`,
  // inspect the holding's active paddock gate graph for a clean multi-hop
  // chained corridor across unoccupied intermediate blocks.
  let planned = corridorFor(ring(from.boundary), ring(to.boundary), head, metresPerUnit, exclusions, gate)
  let hopFieldIds: number[] = [fromFieldId, Number(to.id)]
  let chainedHops = 1

  if (!gate) {
    const farmFields = await Field.where('farm_id', farmId).where('status', 'active').get() as any[]
    const links: GateLink[] = []
    for (const f of farmFields) {
      for (const g of parseGates(f.gates))
        links.push({ fromFieldId: Number(f.id), toFieldId: g.toFieldId, gate: vec(g.x, g.y) })
    }
    if (links.length > 0) {
      const otherHerds = await Herd.where('farm_id', farmId).whereIn('status', ['grazing', 'moving']).get() as any[]
      const blocked = new Set<number>(
        otherHerds
          .filter(h => Number(h.id) !== Number(herd.id) && Number(h.field_id) > 0)
          .map(h => Number(h.field_id)),
      )
      const path = shortestGatePath(fromFieldId, Number(to.id), links, blocked)
      if (path && path.gates.length >= 2) {
        const byId = new Map(farmFields.map(f => [Number(f.id), f]))
        const rings = path.fieldIds.map((fid) => {
          const b = ring(byId.get(fid)?.boundary)
          return b.length > 2 ? b : fallbackRing()
        })
        const allExclusions = parseExclusions(...path.fieldIds.map(fid => byId.get(fid)?.exclusions))
        const totalHa = path.fieldIds.reduce((sum, fid) => sum + Number(byId.get(fid)?.hectares ?? 0), 0)
        const chainScale = Math.sqrt(Math.max(totalHa, 0.5) * 10_000)
        const chainCorridor = planChainedCorridor(rings, path.gates, chainScale, {
          exclusions: allExclusions,
          head,
        })
        planned = {
          corridor: chainCorridor,
          gate: path.gates[0]!,
          gateAssumed: false,
          metresPerUnit: chainScale,
          clearanceM: corridorClearanceM(chainCorridor, allExclusions, chainScale),
        }
        persistedExclusions = allExclusions
        hopFieldIds = path.fieldIds
        chainedHops = path.gates.length
      }
    }
  }

  // Require holding-wide ops approval OR active approvals covering EVERY traversed block.
  if (!approvalsCoverAllBlocks(herdingApprovals, hopFieldIds))
    return { ok: false, status: 403, error: 'Automated herding requires active on-site ops approval covering all traversed blocks.' }

  // Enforce statutory PflSchG PHI/REI pesticide grazing lockout on destination and intermediate blocks.
  const lockoutBlock = checkGrazingLockoutsForBlocks(farmId, hopFieldIds.slice(1), now)
  if (lockoutBlock)
    return { ok: false, status: 422, error: lockoutBlock }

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

  let move: any
  try {
    move = await HerdMove.create({
      farm_id: farmId,
      herd_id: Number(herd.id),
      from_field_id: fromFieldId,
      to_field_id: Number(to.id),
      reason,
      status: 'planned',
      corridor: JSON.stringify({
        ...planned.corridor,
        gate: planned.gate,
        gateWidthM: surveyed?.widthM,
        assumed: planned.gateAssumed,
        hops: chainedHops,
        fieldPath: hopFieldIds,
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
      weather_snapshot: JSON.stringify(request.weather ?? {}),
      head_before: head,
      fleet_mode: request.fleetMode === 'brace' ? 'brace' : 'single',
      summary,
    } as any)
  }
  catch (err) {
    if (isUniqueViolation(err))
      return { ok: false, status: 409, error: 'That mob already has a move planned or under way.' }
    throw err
  }

  return { ok: true, move: move as any, warnings: preflight.warnings }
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
): Promise<MoveResult> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'authorise')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const herd = await Herd.where('id', Number(move.herd_id)).where('farm_id', Number(move.farm_id)).first() as any

  const traversedBlocks = traversedBlocksFromMove(move)
  const herdingApprovals = await FarmCapability
    .where('farm_id', Number(move.farm_id))
    .where('feature_slug', 'automated-herding')
    .where('status', 'active')
    .get() as any[]
  if (!approvalsCoverAllBlocks(herdingApprovals, traversedBlocks))
    return { ok: false, status: 403, error: 'Automated herding requires active on-site ops approval covering all traversed blocks before authorising moves.' }

  const lockoutBlock = checkGrazingLockoutsForBlocks(Number(move.farm_id), traversedBlocks.slice(1), now)
  if (lockoutBlock)
    return { ok: false, status: 422, error: lockoutBlock }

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

  const context = envelopeContextForHerd(herd, weather)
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
      weather_snapshot: JSON.stringify({ ...(weather ?? {}), thi: preflight.thi }),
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
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any, warnings: preflight.warnings }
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
): Promise<MoveResult> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return { ok: false, status: 403, error: 'No holding in scope.' }

  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', farmIds).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  if (hasExpired(move, now)) {
    await HerdMove.where('id', Number(move.id)).where('status', 'authorised').update({ status: 'expired' } as any)
    return { ok: false, status: 409, error: 'This authorisation window has lapsed. Plan or authorise a fresh move.' }
  }

  const step = transition(String(move.status ?? ''), 'start')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  if (missionId != null) {
    const ownedMission = await Mission
      .where('id', missionId)
      .where('farm_id', Number(move.farm_id))
      .first() as any
    if (!ownedMission?.id)
      return { ok: false, status: 404, error: 'Mission not found on this holding.' }
  }

  const doStart = async (runner: typeof db) => {
    const startedRow = await runner.updateTable('herd_moves')
      .set({
        status: step.status,
        mission_id: missionId ?? move.mission_id ?? null,
        started_at: now.toISOString(),
      })
      .where('id', '=', Number(move.id))
      .where('farm_id', '=', Number(move.farm_id))
      .where('status', '=', String(move.status))
      .returning(['id'])
      .executeTakeFirst()

    if (!startedRow)
      return null

    await runner.updateTable('herds')
      .set({ status: 'moving' })
      .where('id', '=', Number(move.herd_id))
      .where('farm_id', '=', Number(move.farm_id))
      .execute()

    return startedRow
  }

  const startedRow = typeof (db as any).transaction === 'function'
    ? await (db as any).transaction(async (trx: typeof db) => doStart(trx))
    : await doStart(db)

  if (!startedRow)
    return { ok: false, status: 409, error: 'Move state changed concurrently before launch.' }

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

  const safeNum = (v: number | undefined, fallback = 0): number =>
    v != null && Number.isFinite(v) && v >= 0 ? v : fallback

  const peakMobSpeedMs = safeNum(outcome.peakMobSpeedMs)
  const driveMinutes = safeNum(outcome.driveMinutes)
  const closestApproachM = safeNum(outcome.closestApproachM)
  const peakAltitudeM = safeNum(outcome.peakAltitudeM)
  const peakDistress = Math.min(1, safeNum(outcome.peakDistress))
  const peakReceivedSplDb = safeNum(outcome.peakReceivedSplDb)
  const easeOffs = Math.floor(safeNum(outcome.easeOffs))
  const speakerCues = Math.floor(safeNum(outcome.speakerCues))
  const observedFlightZoneM = safeNum(outcome.observedFlightZoneM)
  const headAfter = Math.floor(safeNum(outcome.headAfter))
  const stragglers = Math.floor(safeNum(outcome.stragglers))
  const batteryEndPct = outcome.batteryEndPct != null ? Math.min(100, Math.round(safeNum(outcome.batteryEndPct, 100))) : 100
  const reliefSwaps = Math.floor(safeNum(outcome.reliefSwaps))

  const scored = scoreMoveOutcome({
    status: 'complete',
    headBefore: Number(move.head_before ?? headAfter ?? 1),
    headAfter,
    stragglers,
    closestApproachM,
    peakMobSpeedMs,
    peakReceivedSplDb,
    peakAltitudeM,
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
        status: step.status,
        peak_mob_speed_ms: peakMobSpeedMs,
        drive_minutes: driveMinutes,
        closest_approach_m: closestApproachM,
        peak_altitude_m: peakAltitudeM,
        peak_distress: peakDistress,
        peak_received_spl_db: peakReceivedSplDb,
        ease_offs: easeOffs,
        speaker_cues: speakerCues,
        observed_flight_zone_m: observedFlightZoneM,
        head_after: headAfter,
        head_stragglers: stragglers,
        stockmanship_score: scored.stockmanshipScore,
        score_breakdown: JSON.stringify(scored.scoreBreakdown),
        battery_end_pct: batteryEndPct,
        relief_swaps: reliefSwaps,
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
    if (herd?.id) {
      const prevZone = Number(herd.observed_flight_zone_m ?? 0)
      const nextZone = observedFlightZoneM > 0
        ? (prevZone > 0 ? Math.round(prevZone * 0.7 + observedFlightZoneM * 0.3) : Math.round(observedFlightZoneM))
        : prevZone

      const wasCalm = easeOffs <= 2 && peakDistress < 0.7
      const hadSevereDistress = easeOffs >= 4 || peakDistress >= 0.85
      const prevCalm = Number(herd.calm_moves_completed ?? 0)
      const calmCount = hadSevereDistress ? 0 : prevCalm + (wasCalm ? 1 : 0)
      const habituated = Boolean(herd.drone_habituated) || calmCount >= 3

      await runner.updateTable('herds')
        .set({
          field_id: Number(move.to_field_id),
          status: 'grazing',
          head_count: headAfter > 0 ? headAfter : Number(herd.head_count ?? 0),
          observed_flight_zone_m: nextZone,
          calm_moves_completed: calmCount,
          drone_habituated: habituated,
        })
        .where('id', '=', Number(herd.id))
        .where('farm_id', '=', Number(move.farm_id))
        .execute()
    }

    return completedRow
  }

  const completedRow = typeof (db as any).transaction === 'function'
    ? await (db as any).transaction(async (trx: typeof db) => doComplete(trx))
    : await doComplete(db)

  if (!completedRow)
    return { ok: false, status: 409, error: 'Move state changed concurrently before completion.' }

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
    abort_reason: reason.slice(0, 300) || 'Stopped from the dashboard.',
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

    const scored = scoreMoveOutcome({
      status: 'aborted',
      headBefore: Number(move.head_before ?? 1),
      headAfter: 0,
      stragglers: Number(patch.head_stragglers ?? move.head_stragglers ?? 0),
      closestApproachM: Number(patch.closest_approach_m ?? move.closest_approach_m ?? 0),
      peakMobSpeedMs: Number(patch.peak_mob_speed_ms ?? move.peak_mob_speed_ms ?? 0),
      peakReceivedSplDb: Number(patch.peak_received_spl_db ?? move.peak_received_spl_db ?? 0),
      peakAltitudeM: Number(patch.peak_altitude_m ?? move.peak_altitude_m ?? 0),
      peakDistress: Number(patch.peak_distress ?? move.peak_distress ?? 0),
      easeOffs: Number(patch.ease_offs ?? move.ease_offs ?? 0),
      driveMinutes: Number(patch.drive_minutes ?? move.drive_minutes ?? 0),
      envelope: {
        minStandoffM: Number(move.min_standoff_m ?? 25),
        maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 1.6),
        maxReceivedSplDb: Number(move.max_received_spl_db ?? 52),
        maxAltitudeM: Number(move.max_altitude_m ?? 110),
        maxDriveMinutes: Number(move.max_drive_minutes ?? 20),
      },
    })
    patch.stockmanship_score = scored.stockmanshipScore
    patch.score_breakdown = JSON.stringify(scored.scoreBreakdown)
  }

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
      await updater.updateTable('herds')
        .set({ status: 'grazing', updated_at: now.toISOString() } as any)
        .where('id', '=', Number(move.herd_id))
        .where('farm_id', '=', Number(move.farm_id))
        .execute()
    }
    return true
  }

  const abortedOk = typeof (db as any).transaction === 'function'
    ? await (db as any).transaction(async (trx: any) => runAbort(trx))
    : await runAbort(db)

  if (!abortedOk)
    return { ok: false, status: 409, error: 'Move state changed concurrently before abort.' }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any }
}

/** Reject a proposal without ever authorising it. */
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

/** Lapse the authorisations nobody acted on directly in SQL (chunked to stay below SQLite's 999-param limit). */
export async function expireStaleMoves(farmScope: FarmScope, now = new Date()): Promise<number> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return 0

  const nowIso = now.toISOString()
  let totalExpired = 0
  const CHUNK_SIZE = 200

  for (let i = 0; i < farmIds.length; i += CHUNK_SIZE) {
    const chunk = farmIds.slice(i, i + CHUNK_SIZE)
    if (typeof (db as any).updateTable === 'function') {
      const updatedRows = await (db as any).updateTable('herd_moves')
        .set({ status: 'expired', updated_at: nowIso })
        .where('farm_id', 'in', chunk)
        .where('status', '=', 'authorised')
        .where('expires_at', 'is not', null)
        .where('expires_at', '>', '')
        .where('expires_at', '<=', nowIso)
        .returning(['id', 'farm_id', 'herd_id', 'status'])
        .execute() as any[]
      totalExpired += updatedRows.length
      for (const row of updatedRows)
        emitMoveUpdated(row)
    }
    else {
      const authorised = await HerdMove
        .whereIn('farm_id', chunk)
        .where('status', 'authorised')
        .get() as any[]
      const expiredIds = authorised
        .filter(move => hasExpired(move, now))
        .map(move => Number(move.id))
        .filter(id => Number.isInteger(id) && id > 0)
      if (expiredIds.length > 0) {
        await HerdMove.whereIn('id', expiredIds).whereIn('farm_id', chunk).where('status', 'authorised').update({ status: 'expired' } as any)
        totalExpired += expiredIds.length
      }
    }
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
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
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
    `<svg class="mt-2.5 max-w-[360px] tech-diagram" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">`,
    `<title>${esc(label)}</title>`,
    `<rect class="td-map-plate" x="2" y="2" width="${w - 4}" height="${h - 4}" rx="6"/>`,
    exclPolys,
    `<polyline points="${line}" fill="none" class="td-flight"/>`,
    `<circle class="td-waypoint" cx="${xOf(pts[0]![0])}" cy="${yOf(pts[0]![1])}" r="3.5"/>`,
    `<circle class="td-waypoint" cx="${xOf(pts[pts.length - 1]![0])}" cy="${yOf(pts[pts.length - 1]![1])}" r="3.5"/>`,
    gate ? `<circle class="td-drone" cx="${xOf(gate.x)}" cy="${yOf(gate.y)}" r="4.2"/>` : '',
    `<text class="td-label-muted" x="14" y="${h - 6}">${esc(fromName || 'From')}</text>`,
    `<text class="td-label-muted" x="${w - 14}" y="${h - 6}" text-anchor="end">${esc(toName || 'To')}</text>`,
    '</svg>',
  ].join('')
}

export async function movesFor(farmScope: FarmScope, now = new Date()): Promise<Record<string, unknown>[]> {
  const farmIds = normaliseFarmIds(farmScope)
  if (farmIds.length === 0)
    return []

  await expireStaleMoves(farmIds, now)

  const moves = await HerdMove.whereIn('farm_id', farmIds).orderByDesc('id').limit(200).get() as any[]
  if (moves.length === 0)
    return []

  const fields = await Field.whereIn('farm_id', farmIds).get() as any[]
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))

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
    const storedScore = Number(move.stockmanship_score ?? 0)
    const computedScore = (move.status === 'complete' || move.status === 'aborted') && storedScore <= 0
      ? scoreMoveOutcome({
          status: String(move.status),
          headBefore: Number(move.head_before ?? meta?.head ?? 1),
          headAfter: Number(move.head_after ?? 0),
          stragglers: Number(move.head_stragglers ?? 0),
          closestApproachM: Number(move.closest_approach_m ?? 0),
          peakMobSpeedMs: Number(move.peak_mob_speed_ms ?? 0),
          peakReceivedSplDb: Number(move.peak_received_spl_db ?? 0),
          peakAltitudeM: Number(move.peak_altitude_m ?? 0),
          peakDistress: Number(move.peak_distress ?? 0),
          easeOffs: Number(move.ease_offs ?? 0),
          driveMinutes: Number(move.drive_minutes ?? 0),
          envelope: {
            minStandoffM: Number(move.min_standoff_m ?? 25),
            maxMobSpeedMs: Number(move.max_mob_speed_ms ?? 1.6),
            maxReceivedSplDb: Number(move.max_received_spl_db ?? 52),
            maxAltitudeM: Number(move.max_altitude_m ?? 110),
            maxDriveMinutes: Number(move.max_drive_minutes ?? 20),
          },
        })
      : null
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
      abortReason: String(move.abort_reason ?? ''),
      stockmanshipScore: storedScore > 0 ? storedScore : (computedScore?.stockmanshipScore ?? 0),
      scoreBreakdown: parseBreakdown(move.score_breakdown) ?? computedScore?.scoreBreakdown ?? null,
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

  const scored = scoreMoveOutcome({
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
  })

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
      },
      authorisation: {
        authorisedBy: move.authorised_by ? Number(move.authorised_by) : null,
        authorisedAt: String(move.authorised_at ?? ''),
        expiresAt: String(move.expires_at ?? ''),
        startedAt: String(move.started_at ?? ''),
        completedAt: String(move.completed_at ?? ''),
      },
      tierSchGCompliant: scored.tierSchGCompliant,
      stockmanshipScore: Number(move.stockmanship_score ?? 0) > 0 ? Number(move.stockmanship_score) : scored.stockmanshipScore,
      scoreBreakdown: scored.scoreBreakdown,
      acousticHeadroomDb: scored.acousticHeadroomDb,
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
      complianceChecks: scored.checks,
      summary: String(move.summary ?? ''),
    },
  }
}

export type { MoveAction }
