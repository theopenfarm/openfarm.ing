import type { WeatherConditions } from './envelope'
import { config } from '@stacksjs/config'
import { HORIZON_DEG, sunElevationDeg } from '../agronomy/sunset'
import { fetchFieldWeather } from '../agronomy/weather-provider'
import Field from '../../Models/Field'

/**
 * The weather a herding drive is judged against. What the farmer measured on
 * site stands; whatever they left out is filled from the live forecast at the
 * mob's block. The hour is always the server's own civil hour, so quiet hours
 * cannot be skipped by sending a different one, and so is whether it is dark
 * there: a client can only add that it is. When a reading is still missing
 * the welfare check blocks the drive, so weather is never assumed to be fine.
 */
export async function herdWeather(
  fieldId: number | null | undefined,
  supplied: WeatherConditions | undefined,
  now = new Date(),
  options: { fetchImpl?: typeof fetch } = {},
): Promise<WeatherConditions> {
  const weather: WeatherConditions = { ...(supplied ?? {}), localHour: civilHour(now) }
  // Gusts count: a mob is unsettled, and a drone pushed, by the strongest one, not by the average.
  const missing = weather.temperatureC === undefined || weather.humidityPercent === undefined || weather.windSpeedMs === undefined || weather.windGustMs === undefined
  if (!fieldId)
    return weather
  weather.lowLight = weather.lowLight || await isDarkAt(fieldId, now)
  if (!missing)
    return weather

  const place = placeOf(await Field.find(Number(fieldId)))
  if (!place)
    return weather
  const { latitude, longitude } = place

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

/** A field's position, or null when none is recorded. */
function placeOf(field: unknown): { latitude: number, longitude: number } | null {
  const { latitude, longitude } = field as { latitude?: unknown, longitude?: unknown } ?? {}
  if (latitude == null || longitude == null)
    return null
  const place = { latitude: Number(latitude), longitude: Number(longitude) }
  return Number.isFinite(place.latitude) && Number.isFinite(place.longitude) && (place.latitude !== 0 || place.longitude !== 0) ? place : null
}

/** The middle of Germany, for a holding with no field on the map. Sunset across Germany and the Netherlands is within about half an hour of it. */
const MIDDLE_OF_GERMANY = { latitude: 51, longitude: 10 }

/**
 * Whether the sun is below the horizon at a block, which is when livestock
 * stop judging depth and fences well. A block with no position is taken to be
 * where the holding's other fields are.
 */
export async function isDarkAt(fieldId: number, now: Date): Promise<boolean> {
  const field = await Field.find(Number(fieldId)) as { farm_id?: unknown } | undefined
  let place = placeOf(field)
  if (!place && field)
    place = (await Field.where('farm_id', Number(field.farm_id)).get()).map(placeOf).find(found => found !== null) ?? null
  const { latitude, longitude } = place ?? MIDDLE_OF_GERMANY
  return sunElevationDeg(now, latitude, longitude) < HORIZON_DEG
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
