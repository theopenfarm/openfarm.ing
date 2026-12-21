import type { WeatherConditions } from './envelope'
import { config } from '@stacksjs/config'
import { fetchFieldWeather } from '../agronomy/weather-provider'
import Field from '../../Models/Field'

/**
 * The weather a herding drive is judged against. What the farmer measured on
 * site stands; whatever they left out is filled from the live forecast at the
 * mob's block. The hour is always the server's own civil hour, so quiet hours
 * cannot be skipped by sending a different one. When a reading is still missing
 * the welfare check blocks the drive, so weather is never assumed to be fine.
 */
export async function herdWeather(
  fieldId: number | null | undefined,
  supplied: WeatherConditions | undefined,
  now = new Date(),
  options: { fetchImpl?: typeof fetch } = {},
): Promise<WeatherConditions> {
  const weather: WeatherConditions = { ...(supplied ?? {}), localHour: civilHour(now) }
  const missing = weather.temperatureC === undefined || weather.humidityPercent === undefined || weather.windSpeedMs === undefined
  if (!missing || !fieldId)
    return weather

  const field = await Field.find(Number(fieldId)) as { latitude?: unknown, longitude?: unknown } | undefined
  const latitude = Number(field?.latitude)
  const longitude = Number(field?.longitude)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (latitude === 0 && longitude === 0))
    return weather

  const live = await fetchFieldWeather(latitude, longitude, { live: true, now, fetchImpl: options.fetchImpl })
  // Illustrative fallback weather is not an observation, so it fills nothing.
  if (!live.operational)
    return weather
  weather.temperatureC ??= live.airTempC
  weather.humidityPercent ??= live.relativeHumidityPercent
  weather.windSpeedMs ??= live.windSpeedMs
  weather.windGustMs ??= live.gustSpeedMs
  return weather
}

/** The hour on the holding's clock (the app's configured time zone). */
export function civilHour(now: Date): number {
  const hour = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: config.app?.timezone || 'Europe/Berlin' }).format(now)
  return Number(hour)
}
