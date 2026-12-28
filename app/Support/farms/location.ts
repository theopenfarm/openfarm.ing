import type { Position } from './fields'
import type { FarmProfileRecord } from './profiles'
import { db } from '@stacksjs/database'
import { Geocoder } from '@stacksjs/maps'
import { readPosition } from './fields'

/** Where a farm is, and how much of that everybody may know. */

export interface PublicLocation {
  latitude: number
  longitude: number
  precision: 'exact' | 'area'
  /** Metres around the point in which the farm lies; 0 when the point is the farm. */
  radius: number
}

interface Placed { latitude: number | null, longitude: number | null, mapPrecision: 'exact' | 'area' }

/** The squares an "area" is told in, about two by two kilometres in Germany. */
const CELL = { latitude: 0.02, longitude: 0.03 }

const middleOf = (value: number, size: number): number => Math.round((Math.floor(value / size) + 0.5) * size * 1e5) / 1e5

/**
 * What a page, a map or an API answer may say. For an area that is the middle
 * of the square the farm is in: a random offset could be averaged out, and the
 * point itself would only look hidden.
 */
export function publicLocation(farm: Placed): PublicLocation | null {
  if (farm.latitude === null || farm.longitude === null)
    return null
  if (farm.mapPrecision === 'exact')
    return { latitude: farm.latitude, longitude: farm.longitude, precision: 'exact', radius: 0 }
  const latitude = middleOf(farm.latitude, CELL.latitude)
  // From the middle to a corner of the square, so the circle always holds the farm.
  const radius = Math.hypot(CELL.latitude / 2 * 111_320, CELL.longitude / 2 * 111_320 * Math.cos(latitude * Math.PI / 180))
  return { latitude, longitude: middleOf(farm.longitude, CELL.longitude), precision: 'area', radius: Math.ceil(radius / 100) * 100 }
}

/** Where a holding put itself, for its own editor only. */
export async function exactPosition(farmId: number): Promise<Position | null> {
  const row = await db.selectFrom('farm_profiles').select(['latitude', 'longitude']).where('farm_id', '=', farmId).executeTakeFirst()
  return row ? readPosition(row.latitude, row.longitude) : null
}

export function distanceKm(a: Position, b: Position): number {
  const rad = Math.PI / 180
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((b.longitude - a.longitude) * rad / 2) ** 2
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Put a holding's page on the map, or take it off with null. False when it has no page to change. */
export async function setLocation(farmId: number, position: Position | null, precision: 'exact' | 'area', now = new Date()): Promise<boolean> {
  const row = await db.updateTable('farm_profiles')
    .set({ latitude: position?.latitude ?? null, longitude: position?.longitude ?? null, map_precision: precision, updated_at: now.toISOString() } as never)
    .where('farm_id', '=', farmId)
    .where('source', '!=', 'sample')
    .returning(['id'])
    .executeTakeFirst()
  return Boolean(row)
}

export interface FoundPlace extends Position {
  /** The street and house were found, and not only the town. */
  precise: boolean
}

/** Countries the search looks in: a German village name also exists in Ohio. */
const COUNTRIES = ['de', 'at', 'ch', 'nl', 'be', 'lu']

/** Look up a farm's address, or its town when it gives no more. Null when there is no answer. */
export async function findAddress(farm: Pick<FarmProfileRecord, 'street' | 'postalCode' | 'town' | 'region'>): Promise<FoundPlace | null> {
  const town = [farm.postalCode, farm.town].filter(Boolean).join(' ')
  if (!town)
    return null
  const queries = [...(farm.street ? [`${farm.street}, ${town}`] : []), [town, farm.region].filter(Boolean).join(', ')]
  for (const query of queries) {
    try {
      const [place] = await Geocoder.search(query, { limit: 1, countries: COUNTRIES, signal: AbortSignal.timeout(6_000) })
      const position = place ? readPosition(place.center.lat, place.center.lng) : null
      if (position)
        return { ...position, precise: farm.street !== '' && query === queries[0] && place!.placeType === 'address' }
    }
    catch {
      return null
    }
  }
  return null
}

/** Put a listing nobody runs on the map, by its town. It never shows more than the area. */
export async function locateListing(profileId: number, now = new Date()): Promise<boolean> {
  const row = await db.selectFrom('farm_profiles').select(['id', 'postal_code', 'town', 'region']).where('id', '=', profileId).where('latitude', 'is', null).where('claimed_at', 'is', null).where('source', 'in', ['community', 'staff']).executeTakeFirst()
  const place = row ? await findAddress({ street: '', postalCode: String(row.postal_code ?? ''), town: String(row.town ?? ''), region: String(row.region ?? '') }) : null
  if (!place)
    return false
  await db.updateTable('farm_profiles').set({ latitude: place.latitude, longitude: place.longitude, map_precision: 'area', updated_at: now.toISOString() } as never).where('id', '=', profileId).where('latitude', 'is', null).execute()
  return true
}
