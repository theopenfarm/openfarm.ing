import { db } from '@stacksjs/database'
import { addDays, farmClock } from './hours'

/**
 * How much a farm's page is used, as sums per day. Neither the visitor nor
 * their address is written down, and nothing is put on their device, so two
 * visits by one person are simply two.
 */

type Row = Record<string, unknown>

/** What a page reports, and the column it counts in. */
const COUNTED = { view: 'views', directions: 'directions', contact: 'contacts', link: 'links' } as const
export type Visit = keyof typeof COUNTED

export function isVisit(value: unknown): value is Visit {
  return typeof value === 'string' && Object.hasOwn(COUNTED, value)
}

export async function countVisit(profileId: number, what: Visit, now = new Date()): Promise<void> {
  const column = COUNTED[what]
  const at = now.toISOString()
  await db.unsafe(`INSERT INTO farm_page_days (farm_profile_id, day, ${column}, created_at, updated_at) VALUES (?, ?, 1, ?, ?) ON CONFLICT (farm_profile_id, day) DO UPDATE SET ${column} = ${column} + 1, updated_at = excluded.updated_at`, [profileId, farmClock(now).date, at, at])
}

export interface VisitSums { views: number, directions: number, contacts: number, links: number }

/** The last 30 days, today included, and the 30 before them to compare with. */
export async function visitSums(profileId: number, now = new Date()): Promise<{ now: VisitSums, before: VisitSums }> {
  const { date } = farmClock(now)
  const since = addDays(date, -29)
  const rows = await db.unsafe<Row>('SELECT day >= ? AS recent, SUM(views) AS views, SUM(directions) AS directions, SUM(contacts) AS contacts, SUM(links) AS links FROM farm_page_days WHERE farm_profile_id = ? AND day >= ? GROUP BY recent', [since, profileId, addDays(since, -30)])
  const sums = (recent: boolean): VisitSums => {
    const row = rows.find(entry => Boolean(Number(entry.recent)) === recent)
    return { views: Number(row?.views ?? 0), directions: Number(row?.directions ?? 0), contacts: Number(row?.contacts ?? 0), links: Number(row?.links ?? 0) }
  }
  return { now: sums(true), before: sums(false) }
}
