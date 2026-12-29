import { db } from '@stacksjs/database'
import { campaignPhrases } from '../form-spam'
import { likePattern, pageOf } from './lists'

/** The visits farmers ask for on the contact page, and what the team did about them. */

type Row = Record<string, unknown>
const text = (value: unknown): string => String(value ?? '')

export const VISIT_STATUSES = ['new', 'contacted', 'scheduled', 'closed'] as const
export type VisitStatus = typeof VISIT_STATUSES[number]
export const VISITS_PAGE = '/dashboard/requests'
const PER_PAGE = 25
const NOTE_LENGTH = 1000

export const visitStatus = (raw: unknown): VisitStatus | null => VISIT_STATUSES.find(status => status === raw) ?? null

export interface VisitRequest {
  id: number
  name: string
  email: string
  farmName: string
  segment: string
  hectares: number | null
  message: string
  status: VisitStatus
  filtered: boolean
  note: string
  /** The administrator who last changed it, by name. */
  handledBy: string
  handledAt: string
  createdAt: string
  /** How many other requests came from the same address. */
  others: number
}

// Only static application phrases enter this SQL. No request data is interpolated.
const consonants = '[bcdfghjklmnpqrstvwxz]'.repeat(7)
const campaignSql = campaignPhrases.map(terms => `(${terms.map(term =>
  `instr(lower(COALESCE(r.message, '')), '${term.replaceAll("'", "''")}') > 0`).join(' AND ')})`).join(' OR ')

// Older automated submissions predate the public form checks. Keep them
// reviewable in All. An explicit staff decision always takes precedence.
export const WAITING_VISIT = `COALESCE(r.status, 'new') = 'new' AND (
  r.handled_at IS NOT NULL OR NOT (
    (r.name || ' ' || COALESCE(r.farm_name, '')) LIKE '%http://%'
    OR (r.name || ' ' || COALESCE(r.farm_name, '')) LIKE '%https://%'
    OR COALESCE(r.message, '') LIKE '%<a href=%'
    OR ${campaignSql}
    OR (length(COALESCE(r.message, '')) BETWEEN 45 AND 2000 AND lower(r.message) NOT GLOB '*[^a-z .]*'
      AND lower(r.message) GLOB '*${consonants}* *${consonants}* *${consonants}*')
    OR (COALESCE(r.message, '') GLOB 'ME[A-Z][A-Z][A-Z][A-Z]*[0-9][0-9][0-9][0-9]*MA[A-Z][A-Z][A-Z][A-Z]*'
      AND r.message NOT GLOB '*[^A-Z0-9]*')
    OR (lower(r.name) = 'test user' AND lower(COALESCE(r.farm_name, '')) = 'test company' AND COALESCE(r.message, '') = '')
    OR (r.name = COALESCE(r.farm_name, '') AND length(r.name) >= 6 AND (
      r.name = COALESCE(r.message, '')
      OR (r.name GLOB '[A-Z][a-z]*[A-Z][a-z][a-z][a-z]*' AND r.name NOT GLOB '*[^A-Za-z]*'
        AND COALESCE(r.message, '') = '' AND COALESCE(r.segment, '') = '' AND r.hectares IS NULL)
    ))
  )
)`

export async function visitCounts(): Promise<Record<VisitStatus | 'all', number>> {
  const rows = await db.unsafe<Row>(`SELECT COALESCE(r.status, 'new') AS status, COUNT(*) AS total,
    COUNT(*) FILTER (WHERE ${WAITING_VISIT}) AS waiting FROM demo_requests r GROUP BY 1`)
  const counts = { new: 0, contacted: 0, scheduled: 0, closed: 0, all: 0 }
  for (const row of rows) {
    const status = visitStatus(row.status)
    counts.all += Number(row.total)
    if (status)
      counts[status] = Number(status === 'new' ? row.waiting : row.total)
  }
  return counts
}

/** The requests with one status, or all of them, newest first. */
export async function listVisitRequests({ status = null, search = '', page = 1 }: { status?: VisitStatus | null, search?: string, page?: number } = {}): Promise<{ rows: VisitRequest[], total: number, page: number, pages: number }> {
  const like = likePattern(search)
  const filter = status === 'new' ? WAITING_VISIT : status ? 'r.status = ?' : '1 = 1'
  const where = `${filter} AND (r.name || ' ' || r.email || ' ' || COALESCE(r.farm_name, '')) LIKE ? ESCAPE '\\'`
  const values = status && status !== 'new' ? [status, like] : [like]
  const [count] = await db.unsafe<Row>(`SELECT COUNT(*) AS total FROM demo_requests r WHERE ${where}`, values)
  const { total, current, pages, offset } = pageOf(Number(count?.total ?? 0), page, PER_PAGE)
  const rows = await db.unsafe<Row>(`
    SELECT r.*, CASE WHEN COALESCE(r.status, 'new') = 'new' AND NOT (${WAITING_VISIT}) THEN 1 ELSE 0 END AS filtered,
      u.name AS handler, u.email AS handler_email,
      (SELECT COUNT(*) FROM demo_requests o WHERE LOWER(o.email) = LOWER(r.email) AND o.id <> r.id) AS others
    FROM demo_requests r LEFT JOIN users u ON u.id = r.handled_by
    WHERE ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...values, PER_PAGE, offset])
  return {
    rows: rows.map(row => ({
      id: Number(row.id),
      name: text(row.name),
      email: text(row.email),
      farmName: text(row.farm_name),
      segment: text(row.segment),
      hectares: row.hectares == null ? null : Number(row.hectares),
      message: text(row.message),
      status: visitStatus(row.status) ?? 'new',
      filtered: Boolean(row.filtered),
      note: text(row.note),
      handledBy: text(row.handler || row.handler_email),
      handledAt: text(row.handled_at),
      createdAt: text(row.created_at),
      others: Number(row.others),
    })),
    total,
    page: current,
    pages,
  }
}

/** Write down where a request stands. Says who did it, so two people do not call the same farmer. */
export async function updateVisitRequest(id: number, change: { status: VisitStatus, note: unknown }, staffId: number, now = new Date()): Promise<boolean> {
  const at = now.toISOString()
  const row = await db.updateTable('demo_requests')
    .set({ status: change.status, note: text(change.note).trim().slice(0, NOTE_LENGTH) || null, handled_by: staffId, handled_at: at, updated_at: at } as never)
    .where('id', '=', id)
    .returning(['id'])
    .executeTakeFirst()
  return Boolean(row)
}
