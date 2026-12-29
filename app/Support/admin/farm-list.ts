import type { FarmProfileRecord } from '../farms/profiles'
import { db } from '@stacksjs/database'
import { profileFromRow } from '../farms/profiles'
import { likePattern, pageOf } from './lists'

/** Every farm page there is, whatever its state, for an administrator looking after the directory. */

type Row = Record<string, unknown>

export const FARM_LIST_PAGE = '/dashboard/directory'
export const LISTED_STATUSES = ['published', 'pending', 'draft', 'hidden', 'declined'] as const
export type ListedStatus = typeof LISTED_STATUSES[number]
const PER_PAGE = 30

export const listedStatus = (raw: unknown): ListedStatus | null => LISTED_STATUSES.find(status => status === raw) ?? null

export interface ListedFarm extends FarmProfileRecord {
  /** Who runs the page, by address; '' while nobody does. */
  runBy: string
  /** Linked active holding id, when the page belongs to a holding in the console. */
  holdingId: number | null
  reviews: number
  followers: number
  openQuestions: number
}

export async function farmPageCounts(): Promise<Record<ListedStatus, number>> {
  const counts = { published: 0, pending: 0, draft: 0, hidden: 0, declined: 0 }
  for (const row of await db.unsafe<Row>('SELECT status, COUNT(*) AS total FROM farm_profiles GROUP BY status')) {
    const status = listedStatus(row.status)
    if (status)
      counts[status] = Number(row.total)
  }
  return counts
}

export async function listFarmPages({ status = null, search = '', page = 1 }: { status?: ListedStatus | null, search?: string, page?: number } = {}): Promise<{ rows: ListedFarm[], total: number, page: number, pages: number }> {
  const like = likePattern(search)
  const where = `(? IS NULL OR p.status = ?) AND (p.name || ' ' || COALESCE(p.town, '') || ' ' || COALESCE(p.region, '') || ' ' || COALESCE(u.email, '')) LIKE ? ESCAPE '\\'`
  const from = 'FROM farm_profiles p LEFT JOIN farms f ON f.id = p.farm_id AND f.deleted_at IS NULL LEFT JOIN users u ON u.id = f.user_id'
  const values = [status, status, like]
  const [count] = await db.unsafe<Row>(`SELECT COUNT(*) AS total ${from} WHERE ${where}`, values)
  const { total, current, pages, offset } = pageOf(Number(count?.total ?? 0), page, PER_PAGE)
  const rows = await db.unsafe<Row>(`
    SELECT p.*, f.id AS holding_id, u.email AS run_by,
      (SELECT COUNT(*) FROM farm_reviews r WHERE r.farm_profile_id = p.id AND r.hidden_at IS NULL) AS reviews,
      (SELECT COUNT(*) FROM farm_follows w WHERE w.farm_profile_id = p.id) AS followers,
      (SELECT COUNT(*) FROM farm_questions q WHERE q.farm_profile_id = p.id AND q.answer IS NULL AND q.hidden_at IS NULL) AS questions
    ${from} WHERE ${where} ORDER BY p.name COLLATE NOCASE, p.id LIMIT ? OFFSET ?`, [...values, PER_PAGE, offset])
  return {
    rows: rows.map(row => ({ ...profileFromRow(row), runBy: String(row.run_by ?? ''), holdingId: row.holding_id ? Number(row.holding_id) : null, reviews: Number(row.reviews), followers: Number(row.followers), openQuestions: Number(row.questions) })),
    total,
    page: current,
    pages,
  }
}
