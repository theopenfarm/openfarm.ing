/** What every step of a move shares: the holdings it may touch, the write lock, and its answer. */

import { db, sqliteWriteOptions } from '@stacksjs/database'
import { requireOperationalStore } from '../../sqlite-kv'
import { dispatch } from '@stacksjs/events'

/** Single holding ID or list of owned holding IDs for multi-holding accounts. */
export type FarmScope = number | number[]

export function normaliseFarmIds(scope: FarmScope): number[] {
  const raw = Array.isArray(scope) ? scope : [scope]
  return [...new Set(raw.map(Number).filter(id => Number.isInteger(id) && id > 0))]
}

export class MoveConflict extends Error {}

// Take the holding write lock before reading any reservations. Model calls
// join the transaction, so a competing plan sees the committed route.
export async function withHoldingLock(farmId: number, run: () => Promise<MoveResult>): Promise<MoveResult> {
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

export function emitMoveUpdated(move: any): void {
  if (move)
    void Promise.resolve(dispatch('herdmove:updated', move)).catch(() => {})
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
  /** Why a plan was refused, where the herding page has its own words for it. */
  code?: 'birthing' | 'rest' | 'welfare' | 'no_field' | 'no_gate' | 'occupied' | 'approval'
}

export const REASONS = new Set(['rotation', 'gather', 'hazard', 'fence_breach', 'weather', 'manual'])

export const EMERGENCY_REASONS = new Set(['hazard', 'fence_breach'])

/**
 * What darkness means for a drive. An ordinary one waits for daylight. Leaving
 * a fire or a broken fence cannot, so there it is a warning, and the person
 * who authorises the move decides.
 */
export function lightRule(reason: unknown): 'block' | 'warn' {
  return EMERGENCY_REASONS.has(String(reason ?? '')) ? 'warn' : 'block'
}
