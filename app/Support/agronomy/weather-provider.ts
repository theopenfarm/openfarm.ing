import { log } from '@stacksjs/logging'
import type { FrostInversionVerdict } from './field-science'
import { DEFAULT_BLOSSOM_DAMAGE_C } from './orchard-frost'
import { evaluateDeltaTSprayWindow } from './spray-compliance'
import { evaluateWeatherWindow } from './sustainability'

/**
 * Field-Coordinate Weather Forecast Adapter (Open-Meteo, best model for the position) with
 * sliding-window circuit breaker, 15-minute TTL cache, and deterministic
 * offline fallback so rural operations never block on upstream API outages.
 */

export interface FieldWeatherSnapshot {
  source: 'open-meteo' | 'offline-fallback'
  operational: boolean
  observedAt?: string
  latitude: number
  longitude: number
  fetchedAt: string
  airTempC: number
  relativeHumidityPercent: number
  windSpeedMs: number
  gustSpeedMs: number
  precipitationMmH: number
  cloudCoverOctas: number
  deltaT: ReturnType<typeof evaluateDeltaTSprayWindow>
  flightWindow: ReturnType<typeof evaluateWeatherWindow>
  /** `not_assessed` when the figures are a sample and no live observation was available. */
  frostRisk: FrostInversionVerdict
}

interface CacheItem {
  expiresAtMs: number
  snapshot: FieldWeatherSnapshot
}

const MAX_WEATHER_CACHE_ENTRIES = 500
const weatherCache = new Map<string, CacheItem>()
let cbFailures = 0
let cbOpenUntilMs = 0

function setWeatherCache(key: string, item: CacheItem): void {
  if (weatherCache.has(key))
    weatherCache.delete(key)
  weatherCache.set(key, item)
  while (weatherCache.size > MAX_WEATHER_CACHE_ENTRIES) {
    const oldest = weatherCache.keys().next().value
    if (oldest === undefined)
      break
    weatherCache.delete(oldest)
  }
}

export function weatherCircuitState(): { state: 'closed' | 'open', consecutiveFailures: number } {
  return {
    state: cbOpenUntilMs > Date.now() ? 'open' : 'closed',
    consecutiveFailures: cbFailures,
  }
}

function frostNotAssessed(advisory: string): FrostInversionVerdict {
  return { risk: 'not_assessed', inversionStrengthC: null, estimatedCoolingRateCPerHr: null, hoursUntilDamageThreshold: null, mixingFlightEffective: false, advisory }
}

export function buildDeterministicFallbackWeather(latitude: number, longitude: number, now = new Date()): FieldWeatherSnapshot {
  // Approximate local solar hour from longitude (15 deg per hour) instead of raw UTC.
  const lonOffsetHours = Number.isFinite(longitude) ? Math.round(longitude / 15) : 0
  const hour = ((now.getUTCHours() + lonOffsetHours) % 24 + 24) % 24
  const isNight = hour < 6 || hour >= 20
  const airTempC = isNight ? 8.5 : 16.5
  const rh = isNight ? 78 : 56
  const windSpeedMs = isNight ? 2.1 : 3.4
  const gustSpeedMs = windSpeedMs + 1.4
  const precipitationMmH = 0
  const cloudCoverOctas = 3

  const deltaT = evaluateDeltaTSprayWindow(airTempC, rh)
  return {
    source: 'offline-fallback',
    operational: false,
    latitude,
    longitude,
    fetchedAt: now.toISOString(),
    airTempC,
    relativeHumidityPercent: rh,
    windSpeedMs,
    gustSpeedMs,
    precipitationMmH,
    cloudCoverOctas,
    deltaT: { ...deltaT, sprayPermitted: false, advisory: 'Illustrative weather only.' },
    flightWindow: {
      scoutingPermitted: false, sprayingPermitted: false, herdingPermitted: false, ofr1GroundPermitted: false,
      thiHeatIndex: Number.NaN, reasons: ['Live observations unavailable. Sample weather cannot clear dispatch.'],
    },
    frostRisk: frostNotAssessed('Live observations unavailable. Frost risk was not assessed.'),
  }
}

export async function fetchFieldWeather(
  latitude: number,
  longitude: number,
  options: { live?: boolean, fetchImpl?: typeof fetch, now?: Date } = {},
): Promise<FieldWeatherSnapshot> {
  const now = options.now ?? new Date()
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude))
    throw new RangeError('Field weather needs a real latitude and longitude.')
  const safeLat = Math.max(-90, Math.min(90, latitude))
  const safeLon = Math.max(-180, Math.min(180, longitude))
  const lat = Math.round(safeLat * 100) / 100
  const lon = Math.round(safeLon * 100) / 100
  const key = `${options.live ? 'live' : 'offline'}:${lat},${lon}`

  const cached = weatherCache.get(key)
  if (cached && cached.expiresAtMs > now.getTime()) {
    // Refresh LRU order on hit
    weatherCache.delete(key)
    weatherCache.set(key, cached)
    return cached.snapshot
  }

  if (!options.live || cbOpenUntilMs > now.getTime()) {
    const fallback = buildDeterministicFallbackWeather(lat, lon, now)
    setWeatherCache(`offline:${lat},${lon}`, { expiresAtMs: now.getTime() + 5 * 60_000, snapshot: fallback })
    return fallback
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3_000)

  try {
    // The general forecast, not the DWD ICON endpoint: ICON answers visibility
    // with null, and no flight may be cleared without it.
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,precipitation,cloud_cover,visibility,dew_point_2m&timezone=GMT&wind_speed_unit=ms`
    const fetcher = options.fetchImpl ?? fetch
    const res = await fetcher(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok)
      throw new Error(`Open-Meteo HTTP ${res.status}`)

    const json = await res.json() as { current: Record<string, unknown>, current_units: Record<string, string>, utc_offset_seconds: number }
    const cur = json.current
    const units = json.current_units
    const read = (key: string, unit: string, min: number, max: number): number => {
      const value = cur[key]
      if (units[key] !== unit || typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
        throw new Error(`Invalid weather observation: ${key}`)
      return value
    }
    const observed = Date.parse(`${cur.time}Z`)
    const age = now.getTime() - observed
    if (units.time !== 'iso8601' || json.utc_offset_seconds !== 0 || !Number.isFinite(age) || age < 0 || age >= 30 * 60000)
      throw new Error('Missing or stale weather timestamp.')
    const interval = read('interval', 'seconds', 1, 3600)
    const airTempC = read('temperature_2m', '°C', -90, 65)
    const rh = read('relative_humidity_2m', '%', 0, 100)
    const windSpeedMs = read('wind_speed_10m', 'm/s', 0, 100)
    const gustSpeedMs = read('wind_gusts_10m', 'm/s', 0, 120)
    const precipitationMmH = read('precipitation', 'mm', 0, 500) * 3600 / interval
    const cloudCoverOctas = Math.round(read('cloud_cover', '%', 0, 100) * 0.08)
    const visibilityM = read('visibility', 'm', 0, 1000000)
    const dewPointC = read('dew_point_2m', '°C', -100, 65)

    cbFailures = 0
    cbOpenUntilMs = 0

    // Estimate local solar hour from UTC observation timestamp + longitude so radiative inversions
    // are only inferred during calm nocturnal/dawn hours (20:00-07:00), never sunny middays.
    const observedDate = new Date(observed)
    const utcHour = observedDate.getUTCHours() + observedDate.getUTCMinutes() / 60
    const localSolarHour = ((utcHour + lon / 15) % 24 + 24) % 24
    const isNightOrDawn = localSolarHour >= 20 || localSolarHour < 7
    const inversionLikely = isNightOrDawn && windSpeedMs < 2.5 && cloudCoverOctas <= 2

    const deltaT = evaluateDeltaTSprayWindow(airTempC, rh)
    const snapshot: FieldWeatherSnapshot = {
      source: 'open-meteo',
      operational: true,
      observedAt: observedDate.toISOString(),
      latitude: lat,
      longitude: lon,
      fetchedAt: now.toISOString(),
      airTempC,
      relativeHumidityPercent: rh,
      windSpeedMs,
      gustSpeedMs,
      precipitationMmH,
      cloudCoverOctas,
      deltaT,
      flightWindow: evaluateWeatherWindow({
        windSpeedMs,
        gustSpeedMs,
        rainMmH: precipitationMmH,
        temperatureC: airTempC,
        humidityPercent: rh,
        dewPointC,
        visibilityM,
        inversionPresent: deltaT.band === 'inversion_drift_risk' || inversionLikely,
      }),
      // Nobody measured the air at 15 m, and that decides whether a mixing flight helps or harms.
      frostRisk: frostNotAssessed(`Frost risk was not assessed: the air temperature at 15 m was not measured. It is ${airTempC} C near the ground. Do not fly to mix the air on this forecast, and keep ground frost protection ready when it nears ${DEFAULT_BLOSSOM_DAMAGE_C} C.`),
    }
    setWeatherCache(key, { expiresAtMs: Math.min(observed + 30 * 60000, now.getTime() + 15 * 60_000), snapshot })
    return snapshot
  }
  catch (error) {
    log.warn(`[weather] live lookup failed, answering with sample weather: ${error instanceof Error ? error.message : String(error)}`)
    cbFailures += 1
    if (cbFailures >= 3)
      cbOpenUntilMs = now.getTime() + 5 * 60_000
    const fallback = buildDeterministicFallbackWeather(lat, lon, now)
    return fallback
  }
  finally {
    clearTimeout(timer)
  }
}
