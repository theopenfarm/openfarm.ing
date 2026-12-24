import { db, sqliteWriteOptions } from '@stacksjs/database'
import Mission from '../Models/Mission'
import { liveScopes, requiresVisit } from './capabilities'
import { fieldSchedule, surveyStatus } from './flight-cadence'

/** Serialize field archival and flight creation on the same holding row. */
export async function scheduleFlight(farmId: number, fieldId: number, purpose: string, summary: string, capabilityId?: number, now: Date = new Date(), planned?: PlannedDays) {
  return db.transaction(async () => {
    const holding = await db.updateTable('farms').set({ id: farmId }).where('id', '=', farmId)
      .where('deleted_at', 'is', null).returning(['id']).executeTakeFirst()
    if (!holding)
      return null
    const field = await db.selectFrom('fields').select(['id', 'hectares']).where('id', '=', fieldId)
      .where('farm_id', '=', farmId).where('status', '=', 'active').where('deleted_at', 'is', null).executeTakeFirst()
    if (!field)
      return null
    // A switched-off field override hands its field back to the holding scope.
    const scopes = liveScopes(await db.selectFrom('farm_capabilities').selectAll().where('farm_id', '=', farmId).where('feature_slug', '=', purpose).execute() as any[])
    const scope = scopes.find(r => r.field_id === fieldId) ?? scopes.find(r => r.field_id == null)
    if ((requiresVisit(purpose) || capabilityId != null) && scope?.status !== 'active')
      return null
    const history = await db.selectFrom('missions').select(['field_id', 'purpose', 'flown_at', 'updated_at', 'status', 'hectares_covered', 'planned_hectares'])
      .where('farm_id', '=', farmId).where('field_id', '=', fieldId).where('purpose', '=', purpose).execute()
    const schedule = fieldSchedule(purpose, fieldId, Number(scope?.cadence_days ?? 14), history.map(row => ({ ...row, status: surveyStatus(row) })) as any[], now)
    if (schedule.pending || (capabilityId != null && (scope.id !== capabilityId || !schedule.dueNow)))
      return null
    return Mission.create({
      farm_id: farmId, field_id: fieldId, purpose, status: 'scheduled',
      planned_hectares: Number(field.hectares), hectares_covered: 0, summary,
      ...(planned?.from ? { planned_from: planned.from, planned_until: planned.until } : {}),
    } as any)
  }, sqliteWriteOptions())
}

/** The day, or first and last day, a farmer would like a flight. Both null when they gave none. */
export interface PlannedDays { from: string | null, until: string | null }

/** How far ahead a flight can be asked for. */
const MAX_DAYS_AHEAD = 366

function calendarDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    return null
  const ms = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value) ? ms : null
}

/**
 * Read the optional days of a booking form. A last day alone, a day in the
 * past or beyond a year, or a window that ends before it starts is refused
 * (null) rather than dropped, so nobody thinks a date was booked.
 */
export function readPlannedDays(rawFrom: unknown, rawUntil: unknown, today: string): PlannedDays | null {
  const from = String(rawFrom ?? '').trim()
  const until = String(rawUntil ?? '').trim()
  if (!from && !until)
    return { from: null, until: null }
  const start = calendarDay(from)
  const end = until ? calendarDay(until) : start
  const earliest = calendarDay(today)
  if (start === null || end === null || earliest === null || start < earliest || end < start || end > earliest + MAX_DAYS_AHEAD * 86_400_000)
    return null
  return { from, until: until && until !== from ? until : null }
}
