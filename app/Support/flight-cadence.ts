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

export function isCapabilityInSeason(slug: string, now = new Date()): boolean {
  const window = SEASONAL_CAPABILITY_MONTHS[slug]
  if (!window)
    return true
  const month = now.getUTCMonth() + 1
  return month >= window[0] && month <= window[1]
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

/** UTC calendar days. Weather retries remain due. An operator cancellation
 * defers one cycle without counting as a completed flight. */
export function fieldSchedule(slug: string, fieldId: number, cadenceDays: number, history: FlightHistory[], today = new Date()) {
  const own = history.filter(f => Number(f.field_id) === fieldId && f.purpose === slug)
  const complete = own.filter(f => f.status === 'complete')
  const latest = (dates: Array<string | undefined>) => dates.filter(d => d && Number.isFinite(Date.parse(d))).map(d => new Date(d!).toISOString().slice(0, 10)).sort().at(-1) ?? ''
  const lastFlown = latest(complete.map(f => f.flown_at))
  const baseline = latest([lastFlown, ...own.filter(f => f.status === 'cancelled').map(f => f.updated_at)])
  const date = new Date(baseline || today)
  if (baseline)
    date.setUTCDate(date.getUTCDate() + cadenceDays)
  while (!isCapabilityInSeason(slug, date))
    date.setUTCDate(date.getUTCDate() + 1)
  const pending = own.some(f => ['scheduled', 'flying', 'processing'].includes(f.status))
  const due = date.toISOString().slice(0, 10)
  // A grouped row stands for `total` missions; an ungrouped one for itself.
  const flights = complete.reduce((n, f) => n + (f.total === undefined ? 1 : Math.max(0, Number(f.total) || 0)), 0)
  return { lastFlown, flights, due, pending,
    dueNow: !pending && !NON_SCHEDULED_CAPABILITIES.has(slug) && isCapabilityInSeason(slug, today) && due <= today.toISOString().slice(0, 10) }
}
