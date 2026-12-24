import { db } from '@stacksjs/database'
import HerdMove from '../../Models/HerdMove'
import { fanOutSecurityEvent } from '../security/fanout'
import { MoveConflict, withHoldingLock } from './moves/scope'

/**
 * Counting a mob against the number it should have.
 *
 * `head_count` is what was last counted and what a drive is planned with;
 * `expected_head` is how many the holding says there are. A count below that
 * leaves the expected number standing, so animals stay missing until somebody
 * finds them or says they are not coming back.
 */

export type HerdCountSource = 'size' | 'count' | 'drive'

/** Older herds have no expected number of their own; for them the last count stands. */
export function expectedHead(herd: { expected_head?: unknown, head_count?: unknown }): number {
  return Number(herd.expected_head) > 0 ? Number(herd.expected_head) : Number(herd.head_count ?? 0)
}

/** Add a line to the herd's history. Call it in the transaction that changes the herd. */
export async function recordHerdCount(count: { farmId: number, herdId: number, head: number, expected: number, source: HerdCountSource }, now = new Date()): Promise<number> {
  const at = now.toISOString()
  const row = await db.insertInto('herd_counts').values({
    farm_id: count.farmId,
    herd_id: count.herdId,
    counted_at: at,
    head: count.head,
    expected: count.expected,
    source: count.source,
    created_at: at,
    updated_at: at,
  }).returning('id').executeTakeFirstOrThrow()
  return Number(row.id)
}

export type HerdCounted
  = | { ok: true, head: number, expected: number, missing: number }
    | { ok: false, reason: 'herd_moving' | 'conflict' }

/**
 * Store a count somebody made, and raise the alarm when animals are missing.
 *
 * More than expected raises the expected number: calves are born. With
 * `settled` the count becomes the expected number, for animals that were sold
 * or have died. An authorised drive keeps the number it was authorised with
 * and is refused at take-off if the count has changed.
 */
export async function countHerd(
  herd: { farmId: number, herdId: number },
  count: { head: number, settled: boolean, byOwner: boolean },
  options: { now?: Date, fetchImpl?: typeof fetch } = {},
): Promise<HerdCounted> {
  const now = options.now ?? new Date()
  let stored: { id: number, name: string, expected: number, field: string } | null = null
  const result = await withHoldingLock(herd.farmId, async () => {
    const row = await db.selectFrom('herds').select(['id', 'name', 'field_id', 'head_count', 'expected_head', 'status'])
      .where('id', '=', herd.herdId).where('farm_id', '=', herd.farmId).executeTakeFirst()
    const flying = await HerdMove.where('herd_id', herd.herdId).where('farm_id', herd.farmId).where('status', 'flying').first()
    if (!row || row.status === 'archived')
      throw new MoveConflict('This herd is not in use.')
    if (row.status === 'moving' || flying)
      return { ok: false, status: 409, error: 'herd_moving' }
    const before = expectedHead(row)
    await db.updateTable('herds').set({ head_count: count.head, expected_head: count.settled ? count.head : Math.max(before, count.head), updated_at: now.toISOString() })
      .where('id', '=', herd.herdId).where('farm_id', '=', herd.farmId).execute()
    // The history keeps what was expected when this count was made.
    const expected = Math.max(before, count.head)
    const id = await recordHerdCount({ ...herd, head: count.head, expected, source: 'count' }, now)
    const field = row.field_id === null ? null : await db.selectFrom('fields').select(['name']).where('id', '=', Number(row.field_id)).executeTakeFirst()
    stored = { id, name: String(row.name ?? ''), expected, field: String(field?.name ?? '') }
    return { ok: true }
  })
  // Assigned in the callback, which the type checker does not follow.
  const done = stored as { id: number, name: string, expected: number, field: string } | null
  if (!result.ok || !done)
    return { ok: false, reason: result.error === 'herd_moving' ? 'herd_moving' : 'conflict' }

  const missing = count.settled ? 0 : done.expected - count.head
  if (missing > 0) {
    await fanOutSecurityEvent('herd.animals_missing', {
      farm_id: herd.farmId,
      herdId: herd.herdId,
      herdName: done.name,
      fieldName: done.field,
      countId: done.id,
      counted: count.head,
      expected: done.expected,
      missing,
      countedByOwner: count.byOwner,
    }, { now: options.now, fetchImpl: options.fetchImpl, later: true })
  }
  return { ok: true, head: count.head, expected: count.settled ? count.head : done.expected, missing }
}

export interface HerdCountRow { countedAt: string, head: number, expected: number, source: HerdCountSource }

/** The latest counts of every herd on the holding, newest first. */
export async function herdCountHistory(farmId: number, perHerd = 8): Promise<Map<number, HerdCountRow[]>> {
  const rows = await db.unsafe<{ herd_id: unknown, counted_at: unknown, head: unknown, expected: unknown, source: unknown }>(
    `SELECT herd_id, counted_at, head, expected, source FROM (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY herd_id ORDER BY id DESC) AS place FROM herd_counts WHERE farm_id = ?
     ) WHERE place <= ? ORDER BY herd_id, place`,
    [farmId, perHerd],
  )
  const history = new Map<number, HerdCountRow[]>()
  for (const row of rows) {
    const herdId = Number(row.herd_id)
    history.set(herdId, [...(history.get(herdId) ?? []), { countedAt: String(row.counted_at), head: Number(row.head), expected: Number(row.expected), source: String(row.source) as HerdCountSource }])
  }
  return history
}
