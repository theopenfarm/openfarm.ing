/**
 * Planning, authorising and stopping a herding move.
 *
 * The endpoints in `app/Actions/Herding/` are thin on purpose: each one reads a
 * request, calls one function here and turns the answer into a response. The
 * decisions - which fields a caller may name, what hazards and surveyed gates
 * belong to those blocks, whether the mob has finished its mandatory rest
 * window, whether weather/THI and species habituation allow flight, and the
 * complete welfare envelope frozen at authorisation - all live here.
 *
 * Every function takes the farm id the caller has already been narrowed to.
 * None of them accepts a farm from the request.
 */

import type { EnvelopeContext, WeatherConditions } from './envelope'
import type { Ring, Vec } from './geometry'
import type { Corridor } from './planner'
import type { MoveAction } from './state'
import Field from '../../Models/Field'
import Herd from '../../Models/Herd'
import HerdMove from '../../Models/HerdMove'
import { assessPreflightWelfare, envelopeFor } from './envelope'
import { ringCentroid, vec } from './geometry'
import { corridorClearanceM, planCorridor } from './planner'
import { expiryFrom, hasExpired, transition } from './state'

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
    droneHabituated: Boolean(herd?.drone_habituated),
    observedFlightZoneM: Number(herd?.observed_flight_zone_m ?? 0) || undefined,
    weather,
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

/**
 * How many metres one unit of normalised space is worth.
 */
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

  // Enforce mandatory rest cooldown after recent completed or aborted moves
  // (emergency fence_breach / hazard moves may proceed with caution).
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

  // Pull real parcel hazards and any surveyed gate connecting these two blocks.
  const exclusions = parseExclusions(from.exclusions, to.exclusions)
  const surveyed = request.gate
    ? null
    : findSurveyedGate(from.gates, to.gates, fromFieldId, Number(to.id))
  const gate = request.gate ?? (surveyed ? vec(surveyed.x, surveyed.y) : undefined)

  const head = Number(herd.head_count ?? 0)
  const metresPerUnit = metresPerUnitFor(Number(from.hectares ?? 0), Number(to.hectares ?? 0))
  const planned = corridorFor(ring(from.boundary), ring(to.boundary), head, metresPerUnit, exclusions, gate)

  const clearanceText = Number.isFinite(planned.clearanceM)
    ? `, ${planned.clearanceM} m clear of the nearest hazard.`
    : ', with no recorded hazards along the corridor.'
  const summary = planned.gateAssumed
    ? `Route assumes the gate is midway between the two blocks${clearanceText} Check it before authorising.`
    : `Route planned through the recorded gate${clearanceText}`

  const move = await HerdMove.create({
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
    }),
    exclusions: JSON.stringify(exclusions),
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
    summary,
  } as any)

  return { ok: true, move: move as any, warnings: preflight.warnings }
}

/**
 * The human act.
 *
 * Freezes the complete welfare envelope onto the row and opens an authorisation
 * window. Refuses if the mob is inside a mandatory rest window or if pre-flight
 * welfare gates (heat stress THI, high wind, icy footing, low light, or
 * unhabituated horses) fail.
 */
export async function authoriseMove(
  farmId: number,
  moveId: number,
  userId: number,
  now = new Date(),
  weather?: WeatherConditions,
): Promise<MoveResult> {
  const move = await HerdMove.where('id', Number(moveId)).where('farm_id', farmId).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'authorise')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  const herd = await Herd.where('id', Number(move.herd_id)).first() as any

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

  await HerdMove.where('id', Number(move.id)).where('farm_id', farmId).where('status', String(move.status)).update({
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
  } as any)

  const updated = await HerdMove.where('id', Number(move.id)).first()
  return { ok: true, move: updated as any, warnings: preflight.warnings }
}

/** Stop a move, from either side of the launch. */
export async function abortMove(farmId: number, moveId: number, reason: string, now = new Date()): Promise<MoveResult> {
  const move = await HerdMove.where('id', Number(moveId)).where('farm_id', farmId).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'abort')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  await HerdMove.where('id', Number(move.id)).where('farm_id', farmId).where('status', String(move.status)).update({
    status: step.status,
    abort_reason: reason.slice(0, 300) || 'Stopped from the dashboard.',
    completed_at: now.toISOString(),
  } as any)

  const updated = await HerdMove.where('id', Number(move.id)).first()
  return { ok: true, move: updated as any }
}

/** Reject a proposal without ever authorising it. */
export async function rejectMove(farmId: number, moveId: number, reason: string): Promise<MoveResult> {
  const move = await HerdMove.where('id', Number(moveId)).where('farm_id', farmId).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  const step = transition(String(move.status ?? ''), 'reject')
  if (!step.ok)
    return { ok: false, status: 409, error: step.error }

  await HerdMove.where('id', Number(move.id)).where('farm_id', farmId).where('status', String(move.status)).update({
    status: step.status,
    summary: reason.slice(0, 600) || String(move.summary ?? ''),
  } as any)

  return { ok: true, move: (await HerdMove.where('id', Number(move.id)).first()) as any }
}

/** Lapse the authorisations nobody acted on. */
export async function expireStaleMoves(farmId: number, now = new Date()): Promise<number> {
  const authorised = await HerdMove
    .where('farm_id', farmId)
    .where('status', 'authorised')
    .get() as any[]

  let expired = 0
  for (const move of authorised) {
    if (!hasExpired(move, now))
      continue

    await HerdMove.where('id', Number(move.id)).where('farm_id', farmId).where('status', 'authorised').update({ status: 'expired' } as any)
    expired++
  }

  return expired
}

/**
 * The moves on a holding, newest first, with the blocks resolved to names and
 * the full welfare envelope and acoustic/flight outcome attached.
 */
export async function movesFor(farmId: number, now = new Date()): Promise<Record<string, unknown>[]> {
  await expireStaleMoves(farmId, now)

  const moves = await HerdMove.where('farm_id', farmId).orderByDesc('id').get() as any[]
  if (moves.length === 0)
    return []

  const fields = await Field.where('farm_id', farmId).get() as any[]
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))

  const herds = await Herd.where('farm_id', farmId).get() as any[]
  const mobs = new Map(herds.map(herd => [Number(herd.id), String(herd.name ?? '')]))

  return moves.map(move => ({
    id: Number(move.id),
    herd: mobs.get(Number(move.herd_id)) ?? '',
    from: names.get(Number(move.from_field_id)) ?? '',
    to: names.get(Number(move.to_field_id)) ?? '',
    reason: String(move.reason ?? ''),
    status: String(move.status ?? ''),
    summary: String(move.summary ?? ''),
    abortReason: String(move.abort_reason ?? ''),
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
    },
    authorisedAt: String(move.authorised_at ?? ''),
    expiresAt: String(move.expires_at ?? ''),
    startedAt: String(move.started_at ?? ''),
    completedAt: String(move.completed_at ?? ''),
  }))
}

export type { MoveAction }
