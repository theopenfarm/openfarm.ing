import { isoToWallDay, wallMonth } from './local-time'

export const NON_SCHEDULED_CAPABILITIES = new Set([
  'automated-herding',
  'sustainability-dashboard',
  'field-assistant',
])

/** Inclusive active calendar months (1..12) for seasonal agricultural capabilities. */
const SEASONAL_CAPABILITY_MONTHS: Record<string, [number, number]> = {
  'wildlife-rescue': [4, 7],
  'frost-protection': [3, 5],
  'pollination-support': [4, 6],
  'drone-seeding': [3, 10],
  'targeted-weed-control': [3, 10],
  'precision-fertilisation': [2, 9],
  'irrigation-analysis': [4, 9],
  'yield-forecasting': [5, 10],
}

function monthInSeason(slug: string, month: number): boolean {
  const window = SEASONAL_CAPABILITY_MONTHS[slug]
  return !window || (month >= window[0] && month <= window[1])
}

/** Whether the capability flies in the month it is on the holding's calendar. */
export function isCapabilityInSeason(slug: string, now = new Date()): boolean {
  return monthInSeason(slug, wallMonth(now))
}

interface FlightHistory {
  field_id: number
  purpose: string
  status: string
  flown_at?: string
  updated_at?: string
  /** How many missions the row stands for, when the history is grouped by status. */
  total?: number | string
}

/**
 * A completed flight that covered less than half of what was planned, as SQL
 * for the `status` of a history row. It is a flight, and not the survey the
 * field is due.
 */
export const SURVEY_STATUS_SQL = `CASE WHEN status = 'complete' AND hectares_covered > 0 AND hectares_covered < planned_hectares * 0.5 THEN 'partial' ELSE status END`

/** The same for a row already read. */
export function surveyStatus(row: { status?: unknown, hectares_covered?: unknown, planned_hectares?: unknown }): string {
  const covered = Number(row.hectares_covered)
  return row.status === 'complete' && covered > 0 && covered < Number(row.planned_hectares) * 0.5 ? 'partial' : String(row.status)
}

/** Days on the holding's calendar. Weather retries remain due. An operator cancellation
 * defers one cycle without counting as a completed flight. One that covered less than half the
 * field leaves it due, a quarter of a cycle on: soon, without booking a field
 * that can never be covered whole again every day. */
export function fieldSchedule(slug: string, fieldId: number, cadenceDays: number, history: FlightHistory[], today = new Date()) {
  const own = history.filter(f => Number(f.field_id) === fieldId && f.purpose === slug)
  const complete = own.filter(f => f.status === 'complete')
  const latest = (dates: Array<string | undefined>) => dates.filter(d => d && Number.isFinite(Date.parse(d))).map(d => isoToWallDay(d)).sort().at(-1) ?? ''
  const lastFlown = latest(complete.map(f => f.flown_at))
  const lastCancelled = latest(own.filter(f => f.status === 'cancelled').map(f => f.updated_at))
  const baseline = lastCancelled > lastFlown ? lastCancelled : lastFlown
  const localToday = isoToWallDay(today.toISOString())
  // A calendar day, counted on at midnight UTC so that no clock change shifts it.
  const date = new Date(baseline || localToday)
  if (baseline)
    date.setUTCDate(date.getUTCDate() + cadenceDays)
  const partial = latest(own.filter(f => f.status === 'partial').map(f => f.flown_at))
  if (partial) {
    const again = new Date(partial)
    again.setUTCDate(again.getUTCDate() + Math.ceil(cadenceDays / 4))
    if (again > date)
      date.setTime(again.getTime())
  }
  while (!monthInSeason(slug, date.getUTCMonth() + 1))
    date.setUTCDate(date.getUTCDate() + 1)
  const pending = own.some(f => ['scheduled', 'flying', 'processing'].includes(f.status))
  const due = date.toISOString().slice(0, 10)
  // A grouped row stands for `total` missions; an ungrouped one for itself.
  const flights = complete.reduce((n, f) => n + (f.total === undefined ? 1 : Math.max(0, Number(f.total) || 0)), 0)
  return { lastFlown, flights, due, pending,
    dueNow: !pending && !NON_SCHEDULED_CAPABILITIES.has(slug) && isCapabilityInSeason(slug, today) && due <= localToday }
}
