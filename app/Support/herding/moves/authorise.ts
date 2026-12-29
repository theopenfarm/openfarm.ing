/** Authorising a move: a person agrees to it, for the weather there is. */

import type { WeatherConditions } from '../envelope'
import type { DriveReading } from '../weather'
import type { FarmScope, MoveResult } from './scope'
import { db } from '@stacksjs/database'
import FarmCapability from '../../../Models/FarmCapability'
import Herd from '../../../Models/Herd'
import HerdMove from '../../../Models/HerdMove'
import { assessPreflightWelfare, envelopeFor } from '../envelope'
import { readDriveWeather } from '../weather'
import { expiryFrom, hasExpired, transition } from '../state'
import { EMERGENCY_REASONS, emitMoveUpdated, lightRule, normaliseFarmIds, withHoldingLock } from './scope'
import { envelopeContextForHerd } from './inputs'
import { approvalsCoverAllBlocks, checkRoute, emergencyWarnings, restCooldownMinutesRemaining, traversedBlocksFromMove } from './route'
import { MOB_LEFT_THE_READING } from './plan'
import { lapseMove } from './lapse'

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
  let lapsed: unknown
  const result = await withHoldingLock(Number(found.farm_id), () => grantAuthorisation(Number(found.farm_id), moveId, userId, judged, now, (row) => { lapsed = row }))
  emitMoveUpdated(result.ok ? result.move : lapsed)
  return result
}

/** The weather at the block a move's mob stands on, read before the write lock is taken. */
export async function moveWeather(farmScope: FarmScope, moveId: number, supplied?: WeatherConditions, now = new Date()): Promise<DriveReading> {
  const move = await HerdMove.where('id', Number(moveId)).whereIn('farm_id', normaliseFarmIds(farmScope)).first() as any
  const herd = move?.id ? await Herd.where('id', Number(move.herd_id)).where('farm_id', Number(move.farm_id)).first() as any : null
  return readDriveWeather(herd?.field_id, supplied, now)
}

async function grantAuthorisation(farmId: number, moveId: number, userId: number, reading: DriveReading, now: Date, onLapsed: (row: unknown) => void): Promise<MoveResult> {
  const move = await HerdMove.where('id', Number(moveId)).where('farm_id', farmId).first() as any
  if (!move?.id)
    return { ok: false, status: 404, error: 'No such move on this holding.' }

  if (move.status === 'planned' && hasExpired(move, now)) {
    onLapsed(await lapseMove(move, now))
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
  const preflight = assessPreflightWelfare(envelope, context, { light: lightRule(move.reason) })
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
    .where('status', '=', String(move.status) as any)
    .returning(['id'])
    .executeTakeFirst()

  if (!updatedRow)
    return { ok: false, status: 409, error: 'Move state changed concurrently before authorisation completed.' }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  return { ok: true, move: updated as any, warnings: [...preflight.warnings, ...await emergencyWarnings(Number(move.farm_id), String(move.reason ?? ''))] }
}
