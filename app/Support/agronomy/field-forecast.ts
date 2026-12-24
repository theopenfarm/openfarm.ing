import { log } from '@stacksjs/logging'
import { evaluateDeltaTSprayWindow } from './spray-compliance'
import { evaluateWeatherWindow } from './sustainability'

/**
 * The next days at one field: when it can be sprayed and which nights may
 * freeze.
 *
 * Every hour is judged by the same limits as the spray check for right now, so
 * the planner never offers an hour that check would refuse. When the forecast
 * cannot be read there is no plan at all: sample weather would look like one.
 */

const HOUR_MS = 3_600_000
const FORECAST_DAYS = 5
const CACHE_MS = 30 * 60_000
const MAX_CACHE = 500
/** A forecast is off by a degree or two, so a night this close to freezing is worth a look. */
export const FROST_MARGIN_C = 2
/** The B2 rule ends the evening window at 23:00 local time. */
const BEE_CURFEW_HOUR = 23

export type SprayBlocker = 'wind' | 'rain' | 'inversion' | 'damp' | 'warm_dry'

export interface ForecastPoint {
  atMs: number
  airTempC: number
  /** At 80 m. Warmer than the air below it means an inversion, which carries drift away. */
  upperAirTempC: number
  relativeHumidityPercent: number
  dewPointC: number
  /** Rain and strongest gust of the hour that ends here. */
  rainMm: number
  gustSpeedMs: number
  windSpeedMs: number
  visibilityM: number
}

export interface SprayWindow {
  fromMs: number
  untilMs: number
  /** Hours without rain after the window, and whether the forecast ends before any falls. */
  dryHoursAfter: number
  dryToForecastEnd: boolean
  maxGustMs: number
  /** The part after sunset and before 23:00, when a B2 product may go on a flowering stand. */
  afterBeeFlight: { fromMs: number, untilMs: number } | null
}

export interface FrostNight {
  /** The calendar day the night starts on. */
  day: string
  lowestC: number
  lowestAtMs: number
  hoursBelowZero: number
  level: 'frost' | 'near_frost'
}

/** One hour of the forecast and what, if anything, rules out spraying in it. */
export interface ForecastHour { atMs: number, airTempC: number, rainMm: number, gustSpeedMs: number, blockers: SprayBlocker[] }

export interface FieldForecast {
  fetchedAt: string
  untilMs: number
  sprayWindows: SprayWindow[]
  /** What rules out the hours that are no window, most frequent first. */
  blockers: SprayBlocker[]
  frostNights: FrostNight[]
  hours: ForecastHour[]
}

interface Hours { points: ForecastPoint[], sunsets: number[] }

const cache = new Map<string, { expiresAtMs: number, hours: Hours }>()

function reading(name: string, raw: unknown, min: number, max: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max)
    throw new Error(`Invalid forecast value: ${name}`)
  return raw
}

const UNITS = {
  temperature_2m: '°C',
  temperature_80m: '°C',
  relative_humidity_2m: '%',
  dew_point_2m: '°C',
  precipitation: 'mm',
  wind_speed_10m: 'm/s',
  wind_gusts_10m: 'm/s',
  visibility: 'm',
} as const

function parseHours(json: unknown): Hours {
  const body = json as { utc_offset_seconds?: unknown, hourly?: Record<string, unknown[]>, hourly_units?: Record<string, unknown>, daily?: { sunset?: unknown[] } }
  const hourly = body?.hourly
  const times = hourly?.time
  if (body?.utc_offset_seconds !== 0 || !hourly || !Array.isArray(times) || times.length < 2)
    throw new Error('Unreadable forecast.')
  for (const [name, unit] of Object.entries(UNITS)) {
    if (body.hourly_units?.[name] !== unit || hourly[name]?.length !== times.length)
      throw new Error(`Invalid forecast unit or length: ${name}`)
  }
  const points = times.map((time, i): ForecastPoint => {
    const atMs = Date.parse(`${String(time)}Z`)
    if (!Number.isFinite(atMs))
      throw new Error('Invalid forecast time.')
    const at = (name: keyof typeof UNITS, min: number, max: number) => reading(name, hourly[name]![i], min, max)
    return {
      atMs,
      airTempC: at('temperature_2m', -90, 65),
      upperAirTempC: at('temperature_80m', -90, 65),
      relativeHumidityPercent: at('relative_humidity_2m', 0, 100),
      dewPointC: at('dew_point_2m', -100, 65),
      rainMm: at('precipitation', 0, 500),
      windSpeedMs: at('wind_speed_10m', 0, 100),
      gustSpeedMs: at('wind_gusts_10m', 0, 120),
      visibilityM: at('visibility', 0, 1_000_000),
    }
  })
  const sunsets = (body.daily?.sunset ?? []).map(value => Date.parse(`${String(value)}Z`)).filter(Number.isFinite)
  return { points, sunsets }
}

/** Why the hour between two forecast points cannot be sprayed; empty when it can. */
export function sprayBlockers(start: ForecastPoint, end: ForecastPoint): SprayBlocker[] {
  const found = new Set<SprayBlocker>()
  for (const point of [start, end]) {
    const delta = evaluateDeltaTSprayWindow(point.airTempC, point.relativeHumidityPercent)
    const inversionPresent = point.upperAirTempC > point.airTempC
    const weather = {
      windSpeedMs: point.windSpeedMs,
      // Rain and gusts are totals of the hour that ends at `end`.
      gustSpeedMs: Math.max(end.gustSpeedMs, point.windSpeedMs),
      rainMmH: end.rainMm,
      temperatureC: point.airTempC,
      humidityPercent: point.relativeHumidityPercent,
      dewPointC: Math.min(point.dewPointC, point.airTempC),
      visibilityM: point.visibilityM,
      inversionPresent,
    }
    if (evaluateWeatherWindow(weather).sprayingPermitted && delta.sprayPermitted)
      continue
    if (weather.rainMmH > 0)
      found.add('rain')
    if (inversionPresent)
      found.add('inversion')
    // Asked again with calm, dry air: what then passes was stopped by the wind.
    const calm = { ...weather, windSpeedMs: 0, gustSpeedMs: 0, rainMmH: 0, inversionPresent: false }
    const airIsFine = evaluateWeatherWindow(calm).sprayingPermitted && delta.sprayPermitted
    if (!airIsFine)
      found.add(point.airTempC > 25 || point.relativeHumidityPercent < 35 || delta.deltaTC > 8 ? 'warm_dry' : 'damp')
    else if (!evaluateWeatherWindow({ ...weather, rainMmH: 0, inversionPresent: false }).sprayingPermitted)
      found.add('wind')
    // A refused hour is never listed as open for want of a name.
    if (found.size === 0)
      found.add('damp')
  }
  return [...found]
}

/** The instant `hour` o'clock falls on, on the local calendar day of `atMs`. */
function localHourMs(atMs: number, hour: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone }).formatToParts(new Date(atMs))
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value)
  return atMs - (part('hour') * 60 + part('minute')) * 60_000 + hour * HOUR_MS
}

export function planSprayWindows(points: readonly ForecastPoint[], sunsets: readonly number[], nowMs: number, timeZone: string): { windows: SprayWindow[], blockers: SprayBlocker[] } {
  const windows: SprayWindow[] = []
  const counts = new Map<SprayBlocker, number>()
  let open: { from: number, last: number } | null = null
  const close = () => {
    if (!open)
      return
    const { from, last } = open
    open = null
    const fromMs = Math.max(points[from]!.atMs, nowMs)
    const untilMs = points[last]!.atMs
    const rainAt = points.findIndex((point, i) => i > last && point.rainMm > 0)
    const evenings = sunsets.map(sunset => ({ fromMs: Math.max(fromMs, sunset), untilMs: Math.min(untilMs, localHourMs(sunset, BEE_CURFEW_HOUR, timeZone)) }))
    windows.push({
      fromMs,
      untilMs,
      // Rain at a point fell in the hour before it.
      dryHoursAfter: (rainAt === -1 ? points.length - 1 : rainAt - 1) - last,
      dryToForecastEnd: rainAt === -1,
      maxGustMs: Math.max(...points.slice(from + 1, last + 1).map(point => point.gustSpeedMs)),
      afterBeeFlight: evenings.find(evening => evening.untilMs > evening.fromMs) ?? null,
    })
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const [start, end] = [points[i]!, points[i + 1]!]
    if (end.atMs <= nowMs)
      continue
    // A gap in the forecast ends a window rather than being sprayed through.
    const blockers = end.atMs - start.atMs === HOUR_MS ? sprayBlockers(start, end) : null
    if (blockers?.length === 0) {
      if (!open)
        open = { from: i, last: i + 1 }
      else
        open.last = i + 1
      continue
    }
    close()
    for (const blocker of blockers ?? [])
      counts.set(blocker, (counts.get(blocker) ?? 0) + 1)
  }
  close()
  return { windows, blockers: [...counts].sort((a, b) => b[1] - a[1]).map(([blocker]) => blocker) }
}

/** Nights, counted from noon to noon, that freeze or come within two degrees of it. */
export function planFrostNights(points: readonly ForecastPoint[], nowMs: number, timeZone: string): FrostNight[] {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const nights = new Map<string, ForecastPoint[]>()
  for (const point of points) {
    if (point.atMs + HOUR_MS <= nowMs)
      continue
    const key = day.format(new Date(point.atMs - 12 * HOUR_MS))
    nights.set(key, [...(nights.get(key) ?? []), point])
  }
  return [...nights].flatMap(([key, hours]): FrostNight[] => {
    const lowest = hours.reduce((low, point) => point.airTempC < low.airTempC ? point : low)
    if (lowest.airTempC > FROST_MARGIN_C)
      return []
    return [{
      day: key,
      lowestC: lowest.airTempC,
      lowestAtMs: lowest.atMs,
      hoursBelowZero: hours.filter(point => point.airTempC <= 0).length,
      level: lowest.airTempC <= 0 ? 'frost' : 'near_frost',
    }]
  })
}

/** Every hour that has a next one, judged like the spray windows are. */
export function forecastHours(points: readonly ForecastPoint[]): ForecastHour[] {
  return points.slice(0, -1).flatMap((start, i): ForecastHour[] => {
    const end = points[i + 1]!
    // Rain and gusts belong to the hour that ends at a point.
    return end.atMs - start.atMs === HOUR_MS
      ? [{ atMs: start.atMs, airTempC: start.airTempC, rainMm: end.rainMm, gustSpeedMs: end.gustSpeedMs, blockers: sprayBlockers(start, end) }]
      : []
  })
}

/** The plan for a field, or null when no forecast could be read. */
export async function fieldForecast(
  latitude: number,
  longitude: number,
  options: { timeZone: string, now?: Date, fetchImpl?: typeof fetch },
): Promise<FieldForecast | null> {
  const nowMs = (options.now ?? new Date()).getTime()
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0))
    return null
  // About a kilometre: enough for weather, and all the service is told about the field.
  const key = `${latitude.toFixed(2)},${longitude.toFixed(2)}`
  let entry = cache.get(key)
  if (!entry || entry.expiresAtMs <= nowMs) {
    try {
      const [lat, lon] = key.split(',')
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=${Object.keys(UNITS).join(',')}&daily=sunset&forecast_days=${FORECAST_DAYS}&timezone=GMT&wind_speed_unit=ms`
      const response = await (options.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(4_000), headers: { Accept: 'application/json' } })
      if (!response.ok)
        throw new Error(`Open-Meteo HTTP ${response.status}`)
      entry = { expiresAtMs: nowMs + CACHE_MS, hours: parseHours(await response.json()) }
      cache.delete(key)
      cache.set(key, entry)
      if (cache.size > MAX_CACHE)
        cache.delete(cache.keys().next().value!)
    }
    catch (error) {
      log.warn(`[field-forecast] no forecast: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }
  const { points, sunsets } = entry.hours
  const untilMs = points.at(-1)!.atMs
  if (untilMs <= nowMs)
    return null
  const spray = planSprayWindows(points, sunsets, nowMs, options.timeZone)
  return {
    fetchedAt: new Date(entry.expiresAtMs - CACHE_MS).toISOString(),
    untilMs,
    sprayWindows: spray.windows,
    blockers: spray.blockers,
    frostNights: planFrostNights(points, nowMs, options.timeZone),
    hours: forecastHours(points),
  }
}
