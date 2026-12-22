import type { SystemAbortReason } from '../herding/moves'
import type { TransactionDb } from '../transaction'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { emitMoveUpdated, STOP_CLEARS } from '../herding/moves'
import { inTransaction } from '../transaction'

/**
 * Fleet-wide Emergency Halt ("Kill Switch"): atomically aborts all active
 * herding moves, cancels scheduled flights, and pauses active capabilities
 * across all holdings owned by the caller.
 */
export async function emergencyHaltHolding(
  farmIds: number[],
  actorId: number,
  reason: string = 'emergency_halt' satisfies SystemAbortReason,
  now = new Date(),
) {
  if (farmIds.length === 0)
    return { ok: false as const, status: 403, error: 'No holding in scope.' }

  const cleanReason = reason.trim().slice(0, 300) || 'emergency_halt'
  const haltedAt = now.toISOString()

  // Every live move stops as a stop from the console would: aborted, its
  // outcome left unknown, and a drive already in the air holds its herd for a
  // recount and marks its flight failed. Then the remaining flights are
  // stopped and the standing schedules paused, all in one transaction.
  const runHalt = async (runner: TransactionDb) => {
    const live = await runner.selectFrom('herd_moves')
      .select(['id', 'farm_id', 'herd_id', 'status', 'mission_id', 'started_at'])
      .where('farm_id', 'in', farmIds)
      .where('status', 'in', ['planned', 'authorised', 'flying'])
      .execute() as Array<{ id: number, farm_id: number, herd_id: number, status: string, mission_id: number | null, started_at: string | null }>

    const stopPatch: Record<string, unknown> = { status: 'aborted', abort_reason: cleanReason, completed_at: haltedAt, updated_at: haltedAt }
    for (const key of STOP_CLEARS)
      stopPatch[key] = null
    const abortedMoves = live.length === 0
      ? []
      : await runner.updateTable('herd_moves')
        .set(stopPatch as any)
        .where('id', 'in', live.map(move => Number(move.id)))
        .where('status', 'in', ['planned', 'authorised', 'flying'])
        .returning(['id', 'farm_id'])
        .execute()

    const airborne = live.filter(move => move.status === 'flying')
    const airborneHerds = airborne.map(move => Number(move.herd_id))
    if (airborneHerds.length > 0) {
      await runner.updateTable('herds')
        .set({ field_id: null })
        .where('farm_id', 'in', farmIds)
        .where('id', 'in', airborneHerds)
        .where('status', '=', 'moving')
        .execute()
    }

    const stoppedFlights: Array<{ farm_id: number | null }> = []
    for (const move of airborne) {
      if (!move.mission_id)
        continue
      const failed = await runner.updateTable('missions')
        .set({ status: 'failed', flown_at: move.started_at, cancellation_reason: cleanReason, updated_at: haltedAt })
        .where('id', '=', Number(move.mission_id))
        .where('farm_id', '=', Number(move.farm_id))
        .where('status', '=', 'flying')
        .returning(['farm_id'])
        .executeTakeFirst()
      if (failed)
        stoppedFlights.push(failed)
    }

    // Any other flight in the air is stopped short, so it failed; one not yet
    // flown is cancelled.
    const failedFlights = await runner.updateTable('missions')
      .set({ status: 'failed', updated_at: haltedAt, cancellation_reason: cleanReason })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'flying')
      .returning(['farm_id'])
      .execute()
    const cancelledFlights = await runner.updateTable('missions')
      .set({ status: 'cancelled', updated_at: haltedAt, cancellation_reason: cleanReason })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'scheduled')
      .returning(['farm_id'])
      .execute()
    stoppedFlights.push(...failedFlights, ...cancelledFlights)

    const pausedCapabilities = await runner.updateTable('farm_capabilities')
      .set({ status: 'paused', updated_at: haltedAt })
      .where('farm_id', 'in', farmIds)
      .where('status', '=', 'active')
      .returning(['id'])
      .execute()

    return { abortedMoves, stoppedFlights, pausedCapabilities }
  }

  const { abortedMoves, stoppedFlights, pausedCapabilities } = await inTransaction(runHalt, sqliteWriteOptions())

  // After the commit, each stopped move is announced as any stop is, so its
  // alert and the holding's webhooks fire.
  if (abortedMoves.length > 0) {
    const stopped = await db.selectFrom('herd_moves').selectAll()
      .where('id', 'in', abortedMoves.map(row => Number(row.id)))
      .execute()
    for (const move of stopped)
      emitMoveUpdated(move)
  }

  log.warn(`[security:emergency-halt] user=${actorId} farms=${farmIds.join(',')} abortedMoves=${abortedMoves.length} stoppedFlights=${stoppedFlights.length} pausedCapabilities=${pausedCapabilities.length}`)

  const on = (farmId: number, rows: ReadonlyArray<{ farm_id: number | null }>) => rows.filter(row => Number(row.farm_id) === farmId).length
  return {
    ok: true as const,
    abortedMoves: abortedMoves.length,
    cancelledFlights: stoppedFlights.length,
    /** What stopped on each holding: one owner's log must not count another's flights. */
    holdings: farmIds.map(farmId => ({ farmId, abortedMoves: on(farmId, abortedMoves), cancelledFlights: on(farmId, stoppedFlights) })),
    pausedCapabilities: pausedCapabilities.length,
    haltedAt,
  }
}
