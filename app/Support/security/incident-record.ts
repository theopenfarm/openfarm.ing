import { db } from '@stacksjs/database'

/** The columns a change to an incident is decided on. */
export interface IncidentRow {
  id: number
  farm_id: number
  status: string | null
  threat_kind: string | null
  verification_platform: string | null
  response_log: string | null
  legal_hold: number | boolean | null
  purged_at: string | null
  updated_at: string | null
}

export interface IncidentRefusal { ok: false, status: number, error: string }

/** A change: the log entry that says what was done, and the columns it sets. */
export interface IncidentAmendment {
  entry: Record<string, unknown>
  set?: Record<string, unknown>
}

export function safeJsonArray<T = Record<string, unknown>>(raw: unknown): T[] {
  if (!raw)
    return []
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(parsed) ? parsed as T[] : []
  }
  catch {
    return []
  }
}

/** A silent coercion alarm. It goes to people off site and is never shown on the holding's console. */
export const DURESS_THREAT = 'duress_coercion'

/**
 * A response log with only who did what and when. Notes, labels and case
 * references are free text about people, so they go when the incident is purged.
 */
export function purgedResponseLog(raw: unknown): string {
  return JSON.stringify(safeJsonArray(raw).map(({ at, actor, action }) => ({ at, actor, action })))
}

/** A purged log that no longer says which account acted either, for a holding whose owner is erased. */
export function anonymousResponseLog(raw: unknown): string {
  return JSON.stringify(safeJsonArray(raw).map(({ at, actor, action }) => ({ at, actor: String(actor ?? '').startsWith('user:') ? 'user' : actor, action })))
}

/** How the incident was classified. The chain hash is checked against these, so they are never trimmed away. */
const FOUNDING_ACTORS = new Set(['system:fusion', 'system:deterrence', 'system:fence'])

/** The log with one more entry, kept to its founding entries and the newest hundred. */
export function appendToLog(raw: unknown, entry: Record<string, unknown>): string {
  const log = [...safeJsonArray(raw), entry]
  const founding = log.filter(item => FOUNDING_ACTORS.has(String(item.actor)))
  return JSON.stringify([...founding, ...log.filter(item => !FOUNDING_ACTORS.has(String(item.actor))).slice(-100)])
}

/**
 * Change an incident and add to its response log. The row is read, `decide`
 * says what to do with it, and the write happens only if nobody wrote in
 * between; otherwise it is decided again on the fresh row. So no log entry is
 * lost and no decision is made on a status that has moved on.
 */
export async function amendIncident(
  farmIds: number[],
  incidentId: number,
  decide: (row: IncidentRow) => IncidentAmendment | IncidentRefusal,
  now: Date,
): Promise<{ ok: true, before: IncidentRow } | IncidentRefusal> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await db.selectFrom('security_incidents')
      .select(['id', 'farm_id', 'status', 'threat_kind', 'verification_platform', 'response_log', 'legal_hold', 'purged_at', 'updated_at'])
      .where('id', '=', incidentId)
      .where('farm_id', 'in', farmIds)
      .executeTakeFirst() as IncidentRow | undefined
    if (!row?.id)
      return { ok: false, status: 404, error: 'Security incident not found.' }
    const decided = decide(row)
    if ('ok' in decided)
      return decided

    const previous = Date.parse(String(row.updated_at ?? ''))
    // Always later than the last write, so a second writer in the same millisecond is noticed.
    const stamp = now.getTime() > previous || Number.isNaN(previous) ? now.toISOString() : new Date(previous + 1).toISOString()
    let query = db.updateTable('security_incidents')
      .set({
        ...decided.set,
        response_log: appendToLog(row.response_log, { at: now.toISOString(), ...decided.entry }),
        updated_at: stamp,
      } as never)
      .where('id', '=', Number(row.id))
      .where('farm_id', '=', Number(row.farm_id))
      .where('purged_at', 'is', null)
    query = row.updated_at === null ? query.where('updated_at', 'is', null) : query.where('updated_at', '=', row.updated_at)
    const written = await query.returning(['id']).executeTakeFirst()
    if (written)
      return { ok: true, before: row }
  }
  return { ok: false, status: 409, error: 'The incident changed at the same moment. Reload and try again.' }
}

export function isFutureIso(value: unknown, now: Date): boolean {
  if (!value)
    return false
  const date = new Date(String(value))
  return !Number.isNaN(date.getTime()) && date.getTime() > now.getTime()
}

/** An incident still being worked: not yet resolved, dismissed or purged. */
export const OPEN_INCIDENT_STATUSES = ['open', 'verifying', 'escalated'] as const
