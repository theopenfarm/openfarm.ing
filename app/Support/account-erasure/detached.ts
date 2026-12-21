import { db, sqliteWriteOptions } from '@stacksjs/database'
import { eraseHolding } from './erase'
import { keptRecordsOfHolding } from './plan'

/**
 * Holdings detached by account erasure: no owner, hidden, and holding only
 * records a law keeps. Each is erased again with that day's plan, so a
 * record goes when its retention ends and the holding goes with its last.
 */

/** A holding account erasure detached: no owner, hidden, renamed `erased-<id>`. */
export async function detachedHoldingIds(): Promise<number[]> {
  const rows = await db.selectFrom('farms').select(['id', 'slug'])
    .where('user_id', 'is', null).where('deleted_at', 'is not', null).where('slug', 'like', 'erased-%').orderBy('id', 'asc').execute()
  return rows.filter(row => row.slug === `erased-${row.id}`).map(row => Number(row.id))
}

/** Every holding that is not detached: the ones whose records someone still owns. */
export async function ownedHoldingIds(): Promise<Set<string>> {
  const detached = new Set(await detachedHoldingIds())
  const rows = await db.selectFrom('farms').select(['id']).execute()
  return new Set(rows.map(row => Number(row.id)).filter(id => !detached.has(id)).map(String))
}

export interface DetachedHoldingsPurge {
  /** Detached holdings looked at. */
  holdings: number
  /** Of those, deleted because nothing was left to keep. */
  deleted: number
  /** Rows deleted, per table. */
  erased: Record<string, number>
}

/** Erase each detached holding again: what the law no longer keeps goes. One transaction per holding. */
export async function purgeDetachedHoldings(now = new Date()): Promise<DetachedHoldingsPurge> {
  const nowIso = now.toISOString()
  const erased: Record<string, number> = {}
  const ids = await detachedHoldingIds()
  let deleted = 0
  for (const farmId of ids) {
    await db.transaction(async () => {
      const kept = await keptRecordsOfHolding(farmId, now)
      const keptApplications = new Set(kept.filter(k => k.category !== 'legal_hold_incidents').map(k => k.id))
      const keptIncidents = new Set(kept.filter(k => k.category === 'legal_hold_incidents').map(k => k.id))
      if (await eraseHolding(farmId, keptApplications, keptIncidents, nowIso, erased) === 'deleted')
        deleted++
    }, sqliteWriteOptions())
  }
  return { holdings: ids.length, deleted, erased }
}
