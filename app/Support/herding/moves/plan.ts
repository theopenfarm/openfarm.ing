/** Planning a move: a proposal, and the block it reserves. */

import type { WeatherConditions } from '../envelope'
import type { Vec } from '../geometry'
import type { GateLink } from '../planner'
import type { DriveReading } from '../weather'
import type { MoveResult } from './scope'
import FarmCapability from '../../../Models/FarmCapability'
import Field from '../../../Models/Field'
import Herd from '../../../Models/Herd'
import HerdMove from '../../../Models/HerdMove'
import { assessPreflightWelfare, envelopeFor } from '../envelope'
import { readDriveWeather } from '../weather'
import { vec } from '../geometry'
import { corridorClearanceM, planChainedCorridor, planCorridor, shortestGatePath } from '../planner'
import { expiryFrom, PROPOSAL_WINDOW_MINUTES } from '../state'
import { EMERGENCY_REASONS, MoveConflict, REASONS, emitMoveUpdated, withHoldingLock } from './scope'
import { envelopeContextForHerd, findSurveyedGate, exclusionsReadable, parseExclusions, parseGates, ring } from './inputs'
import { approvalsCoverAllBlocks, checkRoute, emergencyWarnings, restCooldownMinutesRemaining, routeFrame, surveyRevision } from './route'
import { expireStaleMoves, lapseMove } from './lapse'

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
export const MOB_LEFT_THE_READING = 'The mob changed block while its weather was being read. Try again.'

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
    return { ok: false, status: 422, code: 'no_field', error: 'That mob is not recorded on a block, so there is nothing to move it from.' }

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
        code: 'rest',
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
  // it does know to be unsafe still stops it. Whether it is dark now says
  // nothing about when the drones will fly.
  const preflight = assessPreflightWelfare(envelope, context, { requireReadings: false, light: 'ignore' })
  if (!preflight.ok)
    return { ok: false, status: 422, code: herd.birthing_active ? 'birthing' : 'welfare', error: preflight.blockReasons[0]!, warnings: preflight.warnings }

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
  if (!request.gate && !path) {
    // Say which it is: a gate nobody recorded, or animals in the way.
    return shortestGatePath(fromFieldId, Number(to.id), links)
      ? { ok: false, status: 422, code: 'occupied', error: 'Other animals stand on every route to that block.' }
      : { ok: false, status: 422, code: 'no_gate', error: 'No recorded gates lead from that block to the other. Record them on the fields page.' }
  }
  const hopFieldIds = path?.fieldIds ?? [fromFieldId, Number(to.id)]
  const routeFields = hopFieldIds.map(id => byId.get(id))
  if (routeFields.some(f => !f))
    return { ok: false, status: 422, error: 'All blocks must be active.' }
  if (!routeFields.every(field => exclusionsReadable(field.exclusions)))
    return { ok: false, status: 422, code: 'no_fly', error: 'A no-fly area on this route cannot be read. Draw it again on the map.' }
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
    return { ok: false, status: 403, code: 'approval', error: 'Automated herding requires active on-site ops approval covering all traversed blocks.' }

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
