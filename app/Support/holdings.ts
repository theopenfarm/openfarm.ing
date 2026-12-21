import { db } from '@stacksjs/database'

export interface LiveHolding {
  id: number
  name: string
  userId: number | null
}

/**
 * Every holding not deleted, in id order, with only the columns the
 * scheduled jobs that walk them all need.
 *
 * Throws when the table cannot be read, so a job reports the outage rather
 * than a quiet night.
 */
export async function liveHoldings(): Promise<LiveHolding[]> {
  const rows = await db.selectFrom('farms')
    .select(['id', 'name', 'user_id'])
    .where('deleted_at', 'is', null)
    .orderBy('id', 'asc')
    .execute() as Array<{ id: unknown, name: unknown, user_id: unknown }>
  return rows
    .map(row => ({ id: Number(row.id), name: String(row.name ?? ''), userId: row.user_id == null ? null : Number(row.user_id) }))
    .filter(holding => Number.isSafeInteger(holding.id) && holding.id > 0)
}
