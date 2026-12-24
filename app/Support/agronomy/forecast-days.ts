import type { ForecastHour, SprayBlocker } from './field-forecast'

/** The forecast as a calendar: one row per day, one cell per hour of the clock. */

export interface DayCell { hour: number, state: 'open' | 'blocked' | 'past' | 'unknown', at?: ForecastHour }
export interface ForecastDay {
  /** The local calendar day, `2026-12-27`. */
  day: string
  cells: DayCell[]
  openHours: number
  lowestC: number
  highestC: number
  rainMm: number
}

export function forecastDays(hours: readonly ForecastHour[], nowMs: number, timeZone: string): ForecastDay[] {
  const clock = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
  const days = new Map<string, Map<number, ForecastHour>>()
  for (const hour of hours) {
    const part = Object.fromEntries(clock.formatToParts(new Date(hour.atMs)).map(item => [item.type, item.value]))
    const day = `${part.year}-${part.month}-${part.day}`
    const cells = days.get(day) ?? new Map<number, ForecastHour>()
    // When the clocks go back an hour comes twice; the stricter one stands.
    const twin = cells.get(Number(part.hour))
    if (!twin || twin.blockers.length === 0)
      cells.set(Number(part.hour), hour)
    days.set(day, cells)
  }
  return [...days].flatMap(([day, found]): ForecastDay[] => {
    const cells = Array.from({ length: 24 }, (_, hour): DayCell => {
      const at = found.get(hour)
      if (!at)
        return { hour, state: 'unknown' }
      return { hour, at, state: at.atMs + 3_600_000 <= nowMs ? 'past' : at.blockers.length === 0 ? 'open' : 'blocked' }
    })
    const ahead = cells.filter(cell => cell.state === 'open' || cell.state === 'blocked')
    if (ahead.length === 0)
      return []
    const temperatures = ahead.map(cell => cell.at!.airTempC)
    return [{
      day,
      cells,
      openHours: ahead.filter(cell => cell.state === 'open').length,
      lowestC: Math.min(...temperatures),
      highestC: Math.max(...temperatures),
      rainMm: Math.round(ahead.reduce((sum, cell) => sum + cell.at!.rainMm, 0) * 10) / 10,
    }]
  })
}

/** How many of the hours ahead each condition rules out, most first. An hour can have several. */
export function blockedHours(days: readonly ForecastDay[]): Array<{ blocker: SprayBlocker, hours: number }> {
  const counts = new Map<SprayBlocker, number>()
  for (const blocker of days.flatMap(day => day.cells).filter(cell => cell.state === 'blocked').flatMap(cell => cell.at!.blockers))
    counts.set(blocker, (counts.get(blocker) ?? 0) + 1)
  return [...counts].map(([blocker, hours]) => ({ blocker, hours })).sort((a, b) => b.hours - a.hours)
}

export interface TemperatureCurve {
  width: number
  height: number
  line: string
  area: string
  /** Where freezing lies, in percent from the top; null when the scale does not reach it. */
  frost: number | null
  ticks: Array<{ value: number, top: number }>
  /** The first hour of each day after the first, in percent from the left. */
  days: Array<{ day: string, left: number }>
  lowest: { value: number, left: number, top: number, atMs: number }
}

/** The air temperature of the hours ahead as one line, on a scale that ends at round degrees. */
export function temperatureCurve(hours: readonly ForecastHour[], nowMs: number, timeZone: string): TemperatureCurve | null {
  const ahead = hours.filter(hour => hour.atMs + 3_600_000 > nowMs)
  if (ahead.length < 2)
    return null
  const [width, height] = [1000, 200]
  const values = ahead.map(hour => hour.airTempC)
  const step = Math.max(...values) - Math.min(...values) > 16 ? 10 : 5
  // Freezing is what the line is read against, so the scale reaches it whenever it is near.
  const floor = Math.floor(Math.min(...values, Math.min(...values) < 10 ? -0.1 : Infinity) / step) * step
  const ceiling = Math.max(floor + step, Math.ceil(Math.max(...values) / step) * step)
  const x = (atMs: number) => (atMs - ahead[0]!.atMs) / (ahead.at(-1)!.atMs - ahead[0]!.atMs)
  const y = (value: number) => (ceiling - value) / (ceiling - floor)
  const points = ahead.map(hour => `${(x(hour.atMs) * width).toFixed(1)} ${(y(hour.airTempC) * height).toFixed(1)}`)
  const percent = (share: number) => Number((share * 100).toFixed(2))
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const named = ahead.map(hour => ({ day: dayOf.format(new Date(hour.atMs)), left: percent(x(hour.atMs)) }))
  const low = ahead.reduce((least, hour) => hour.airTempC < least.airTempC ? hour : least)
  return {
    width,
    height,
    line: `M${points.join('L')}`,
    area: `M${points.join('L')}L${width} ${height}L0 ${height}Z`,
    frost: floor <= 0 && ceiling >= 0 ? percent(y(0)) : null,
    ticks: Array.from({ length: Math.round((ceiling - floor) / step) + 1 }, (_, i) => ceiling - i * step).map(value => ({ value, top: percent(y(value)) })),
    days: named.filter((item, i) => i > 0 && named[i - 1]!.day !== item.day),
    lowest: { value: low.airTempC, left: percent(x(low.atMs)), top: percent(y(low.airTempC)), atMs: low.atMs },
  }
}
