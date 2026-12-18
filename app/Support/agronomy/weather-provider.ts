import { assessFrostInversionRisk } from './field-science'
import { evaluateDeltaTSprayWindow } from './spray-compliance'
import { evaluateWeatherWindow } from './sustainability'

/**
 * Field-Coordinate Weather Forecast Adapter (Open-Meteo / DWD ICON-D2) with
 * sliding-window circuit breaker, 15-minute TTL cache, and deterministic
 * offline fallback so rural operations never block on upstream API outages.
 */

export interface FieldWeatherSnapshot {
  source: 'open-meteo-dwd' | 'offline-fallback'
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
  frostRisk: ReturnType<typeof assessFrostInversionRisk>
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

export function buildDeterministicFallbackWeather(latitude: number, longitude: number, now = new Date()): FieldWeatherSnapshot {
  const hour = now.getUTCHours()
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
    latitude,
    longitude,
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
      dewPointC: airTempC - 4,
      visibilityM: 8000,
      inversionPresent: deltaT.band === 'inversion_drift_risk',
    }),
    frostRisk: assessFrostInversionRisk({
      airTempAt1_5mC: airTempC,
      inversionTempAt15mC: airTempC + (isNight ? 1.2 : -0.4),
      dewPointC: airTempC - 4,
      windSpeedMs,
      cloudCoverOctas,
    }),
  }
}

export async function fetchFieldWeather(
  latitude: number,
  longitude: number,
  options: { live?: boolean, fetchImpl?: typeof fetch, now?: Date } = {},
): Promise<FieldWeatherSnapshot> {
  const now = options.now ?? new Date()
  const safeLat = Number.isFinite(latitude) ? Math.max(-90, Math.min(90, latitude)) : 48.62
  const safeLon = Number.isFinite(longitude) ? Math.max(-180, Math.min(180, longitude)) : 12.18
  const lat = Math.round(safeLat * 100) / 100
  const lon = Math.round(safeLon * 100) / 100
  const key = `${lat},${lon}`

  const cached = weatherCache.get(key)
  if (cached && cached.expiresAtMs > now.getTime()) {
    // Refresh LRU order on hit
    weatherCache.delete(key)
    weatherCache.set(key, cached)
    return cached.snapshot
  }

  if (!options.live || cbOpenUntilMs > now.getTime()) {
    const fallback = buildDeterministicFallbackWeather(lat, lon, now)
    setWeatherCache(key, { expiresAtMs: now.getTime() + 5 * 60_000, snapshot: fallback })
    return fallback
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3_000)

  try {
    const url = `https://api.open-meteo.com/v1/dwd-icon?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,precipitation,cloud_cover&wind_speed_unit=ms`
    const fetcher = options.fetchImpl ?? fetch
    const res = await fetcher(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (!res.ok)
      throw new Error(`Open-Meteo HTTP ${res.status}`)

    const json = await res.json() as { current?: Record<string, number> }
    const cur = json.current ?? {}
    const airTempC = Number(cur.temperature_2m ?? 14)
    const rh = Number(cur.relative_humidity_2m ?? 60)
    const windSpeedMs = Number(cur.wind_speed_10m ?? 3)
    const gustSpeedMs = Number(cur.wind_gusts_10m ?? windSpeedMs + 1.5)
    const precipitationMmH = Number(cur.precipitation ?? 0)
    const cloudCoverOctas = Math.round((Number(cur.cloud_cover ?? 40) / 100) * 8)

    cbFailures = 0
    cbOpenUntilMs = 0

    const deltaT = evaluateDeltaTSprayWindow(airTempC, rh)
    const dewPointC = airTempC - ((100 - rh) / 5)
    const snapshot: FieldWeatherSnapshot = {
      source: 'open-meteo-dwd',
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
        visibilityM: 10000,
        inversionPresent: deltaT.band === 'inversion_drift_risk',
      }),
      frostRisk: assessFrostInversionRisk({
        airTempAt1_5mC: airTempC,
        inversionTempAt15mC: airTempC + (cloudCoverOctas <= 2 ? 1.8 : 0.2),
        dewPointC: airTempC - ((100 - rh) / 5),
        windSpeedMs,
        cloudCoverOctas,
      }),
    }
    setWeatherCache(key, { expiresAtMs: now.getTime() + 15 * 60_000, snapshot })
    return snapshot
  }
  catch {
    cbFailures += 1
    if (cbFailures >= 3)
      cbOpenUntilMs = now.getTime() + 5 * 60_000
    const fallback = buildDeterministicFallbackWeather(lat, lon, now)
    setWeatherCache(key, { expiresAtMs: now.getTime() + 60_000, snapshot: fallback })
    return fallback
  }
  finally {
    clearTimeout(timer)
  }
}
