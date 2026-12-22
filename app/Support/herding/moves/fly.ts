/** Starting a move: the last look before the drones fly. */

import type { WeatherConditions } from '../envelope'
import type { FarmScope, MoveResult } from './scope'
import { db } from '@stacksjs/database'
import FarmCapability from '../../../Models/FarmCapability'
import Herd from '../../../Models/Herd'
import HerdMove from '../../../Models/HerdMove'
import Mission from '../../../Models/Mission'
import { assessPreflightWelfare, envelopeFor } from '../envelope'
import { civilHour, isDarkAt } from '../weather'
import { hasExpired, transition } from '../state'
import { MoveConflict, emitMoveUpdated, lightRule, normaliseFarmIds, withHoldingLock } from './scope'
import { envelopeContextForHerd } from './inputs'
import { approvalsCoverAllBlocks, checkRoute, traversedBlocksFromMove } from './route'
import { lapseMove } from './lapse'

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
    const observed = Object.fromEntries(Object.entries(observations ?? {}).filter(([, value]) => value !== undefined))
    // An authorisation can be an hour and a half old, so the light is looked at again.
    const launchWeather = { ...weather, ...observed, localHour: civilHour(now), lowLight: observations?.lowLight === true || await isDarkAt(ids[0]!, now) }
    const context = envelopeContextForHerd(herd, launchWeather)
    const envelope = envelopeFor(herd.pressure_profile, context)
    const welfare = assessPreflightWelfare(envelope, context, { light: lightRule(move.reason) })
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
