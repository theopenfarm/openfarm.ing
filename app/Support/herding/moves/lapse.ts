/** Moves that will not fly: rejected, or left unanswered or unused too long. */

import type { FarmScope, MoveResult } from './scope'
import { db } from '@stacksjs/database'
import HerdMove from '../../../Models/HerdMove'
import { transition } from '../state'
import { emitMoveUpdated, normaliseFarmIds } from './scope'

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
    .where('status', '=', String(move.status) as any)
    .returning(['id'])
    .executeTakeFirst()

  if (!rejectedRow)
    return { ok: false, status: 409, error: 'Move state changed concurrently before rejection.' }

  const updated = await HerdMove.where('id', Number(move.id)).first()
  emitMoveUpdated(updated)
  return { ok: true, move: updated as any }
}

/** Expire one move that is still in the state it was read in. */
export async function lapseMove(move: { id?: unknown, status?: unknown }, now: Date) {
  return db.updateTable('herd_moves')
    .set({ status: transition(String(move.status ?? ''), 'expire').status, updated_at: now.toISOString() })
    .where('id', '=', Number(move.id))
    .where('status', '=', String(move.status) as any)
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
