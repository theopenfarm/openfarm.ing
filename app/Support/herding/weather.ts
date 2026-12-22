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

/** The weather a drive is judged on, and the block it was read for. */
export interface DriveReading {
  fieldId: number
  weather: WeatherConditions
}

/**
 * Read the weather for a drive before anything takes the write lock.
 *
 * A forecast can take seconds, and SQLite has one writer: fetched inside the
 * transaction, it held up every other write in the app, the emergency halt
 * included. The block comes back with the weather so that the locked check can
 * refuse a reading taken for a block the mob has since left.
 */
export async function readDriveWeather(fieldId: unknown, supplied: WeatherConditions | undefined, now = new Date()): Promise<DriveReading> {
  const id = Number(fieldId) || 0
  return { fieldId: id, weather: await herdWeather(id, supplied, now) }
}

/** The hour on the holding's clock (the app's configured time zone). */
export function civilHour(now: Date): number {
  const hour = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: config.app?.timezone || 'Europe/Berlin' }).format(now)
  return Number(hour)
}
