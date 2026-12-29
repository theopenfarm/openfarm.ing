/** Ending a drive: finished, broken off, and the count that puts a mob back on a block. */

import type { FarmScope, MoveResult } from './scope'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import Field from '../../../Models/Field'
import Herd from '../../../Models/Herd'
import HerdMove from '../../../Models/HerdMove'
import { transition } from '../state'
import { expectedHead, recordHerdCount } from '../herd-counts'
import { scoreMoveOutcome } from '../welfare-report'
import { MoveConflict, emitMoveUpdated, normaliseFarmIds, withHoldingLock } from './scope'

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
      .where('status', '=', String(move.status) as any)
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
      await recordHerdCount({ farmId: Number(move.farm_id), herdId: Number(herd.id), head: headAfter, expected: Math.max(expectedHead(herd), headAfter), source: 'drive' }, now)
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

  const patch: Record<string, unknown> = {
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

  // The status is read under the write lock. Read before it, a stop that
  // arrived as the drive was starting was refused because the status had just
  // changed, while the animals were being driven.
  const refused = await db.transaction(async () => {
    const current = await HerdMove.where('id', Number(move.id)).where('farm_id', Number(move.farm_id)).first() as any
    const step = transition(String(current?.status ?? ''), 'abort')
    if (!step.ok)
      throw new MoveConflict(step.error)
    await db.updateTable('herd_moves').set({ ...patch, status: step.status } as any)
      .where('id', '=', Number(move.id)).where('farm_id', '=', Number(move.farm_id)).execute()
    if (current.status === 'flying') {
      await holdForReconciliation(db, current)
      await finishMission(db, current, true)
    }
    return null
  }, sqliteWriteOptions()).catch((error: unknown) => {
    if (error instanceof MoveConflict)
      return error.message
    throw error
  })
  if (refused !== null)
    return { ok: false, status: 409, error: refused }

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

/**
 * Say where a mob stands after a broken-off drive and how many it is.
 *
 * A count of none is a mob lost entirely. It takes `noneLeft`, a statement of
 * its own, because a 0 can also be a slip of the hand; the herd is then
 * archived, which frees the route it was holding.
 */
export async function reconcileMove(scope: FarmScope, moveId: number, fieldId: number | null, count: number, userId: number, noneLeft = false): Promise<MoveResult> {
  const move = await HerdMove.where('id', moveId).whereIn('farm_id', normaliseFarmIds(scope)).first() as any
  if (!move?.id || move.status !== 'aborted' || !move.started_at)
    return { ok: false, status: 409, error: 'Only an interrupted drive can be reconciled.' }
  const farmId = Number(move.farm_id)
  const result = await withHoldingLock(farmId, async () => {
    const latest = await HerdMove.where('herd_id', Number(move.herd_id)).where('farm_id', farmId).orderByDesc('id').first()
    const lost = noneLeft && count === 0
    const field = !lost && fieldId !== null && await Field.where('id', fieldId).where('farm_id', farmId).where('status', 'active').first()
    const headBefore = Number(move.head_before)
    // Animals can go missing in a broken-off drive: the recount may be lower
    // than the head that set out, never higher, and the loss is recorded. It
    // is measured against that head alone: somebody may already have corrected
    // the herd's own count, and the count just made replaces it.
    if ((!lost && (!field || count <= 0)) || Number(latest?.id) !== moveId || !Number.isSafeInteger(count) || count > headBefore)
      throw new MoveConflict(`Confirm the latest drive, an active field and a head count between 1 and ${headBefore}.`)
    const herd = await db.updateTable('herds').set(lost ? { status: 'archived', head_count: 0 } : { field_id: fieldId, status: 'grazing', head_count: count })
      .where('id', '=', Number(move.herd_id)).where('farm_id', '=', farmId).where('status', '=', 'moving')
      .where('field_id', 'is', null).returning(['id', 'expected_head']).executeTakeFirst()
    if (!herd)
      throw new MoveConflict('Herd is no longer awaiting reconciliation.')
    // The head that set out was expected to arrive; what is short of it stays missing.
    const expected = Math.max(Number(herd.expected_head ?? 0), headBefore)
    if (!lost)
      await db.updateTable('herds').set({ expected_head: expected }).where('id', '=', Number(move.herd_id)).where('farm_id', '=', farmId).execute()
    await recordHerdCount({ farmId, herdId: Number(move.herd_id), head: count, expected, source: 'drive' })
    const missing = headBefore - count
    const summary = `${move.summary ?? ''}
Recount by user ${userId} at ${new Date().toISOString()}: ${lost ? `none of ${headBefore} found` : `${count} of ${headBefore} on block ${fieldId}${missing > 0 ? `, ${missing} missing` : ''}`}.`
    await db.updateTable('herd_moves').set({ summary, head_after: count, head_stragglers: missing, updated_at: new Date().toISOString() }).where('id', '=', moveId).where('farm_id', '=', farmId).execute()
    return { ok: true, move: { id: moveId, fieldId: lost ? null : fieldId, count, missing, summary } }
  })
  if (result.ok)
    emitMoveUpdated(await HerdMove.where('id', moveId).first())
  return result
}
