import { createHmac, randomBytes } from 'node:crypto'
import { opsKvGet, opsKvUpdate } from '../sqlite-kv'
import { scrubSecretsFromString } from './secret-scrubber'

/**
 * Privacy-Preserving Regional Biosecurity & Rural Watch Advisory Network.
 *
 * Coarsens a holding's own field position into a precision-5 Geohash cell
 * (~4.9 km) and redacts emails, phone numbers and number plates before
 * keeping a 7-day advisory, so neighbouring farms get wolf, theft and blight
 * warnings without the publishing holding being named. The rest of the text
 * is shared as written: the form says so, because names cannot be reliably
 * told apart from ordinary words.
 *
 * Each holding keeps at most PER_PUBLISHER_PER_CELL live advisories in a
 * cell, its newest replacing its oldest, so one holding cannot push its
 * neighbours' warnings out.
 */

export type RegionalAdvisoryCategory = 'predator_sighting' | 'rural_theft_pattern' | 'blight_outbreak' | 'herbicide_resistance' | 'biosecurity_zone'

export interface RegionalAdvisory {
  advisoryId: string
  geohash5: string
  category: RegionalAdvisoryCategory
  severity: 'info' | 'warning' | 'critical'
  summary: string
  publishedAt: string
  expiresAt: string
}

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'
const NS_REGIONAL = 'regional:watch'
const SEVEN_DAYS_SEC = 7 * 86_400
const CELL_CAPACITY = 30
export const PER_PUBLISHER_PER_CELL = 3
/** How far from one of its own fields a holding may place an advisory. */
export const PUBLISH_RADIUS_KM = 10

/** An advisory as kept: the public fields plus an opaque publisher tag that is never shown. */
interface StoredAdvisory extends RegionalAdvisory {
  publisher?: string
}

/** A per-deployment tag for a holding, so caps work without storing its id. */
function publisherTag(farmId: number): string {
  const key = process.env.APP_KEY || 'openfarm.ing:regional-watch'
  return createHmac('sha256', key).update(`regional-watch:${farmId}`, 'utf8').digest('hex').slice(0, 16)
}

/** What neighbours see: never the publisher tag. */
function publicView(item: StoredAdvisory): RegionalAdvisory {
  return { advisoryId: item.advisoryId, geohash5: item.geohash5, category: item.category, severity: item.severity, summary: item.summary, publishedAt: item.publishedAt, expiresAt: item.expiresAt }
}

function distanceKm(a: { latitude: number, longitude: number }, b: { latitude: number, longitude: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad
  const dLon = (b.longitude - a.longitude) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Where a holding may publish: the requested point when it lies within
 * PUBLISH_RADIUS_KM of one of the holding's own located fields, the first
 * located field when no point is asked for, and nowhere otherwise.
 */
export function advisoryPosition(
  holdingFields: readonly { latitude: number, longitude: number }[],
  requested?: { latitude: number, longitude: number } | null,
): { latitude: number, longitude: number } | null {
  const located = holdingFields.filter(f => Number.isFinite(f.latitude) && Number.isFinite(f.longitude) && Math.abs(f.latitude) <= 90 && Math.abs(f.longitude) <= 180 && (f.latitude !== 0 || f.longitude !== 0))
  if (located.length === 0)
    return null
  if (!requested)
    return located[0]!
  if (!Number.isFinite(requested.latitude) || !Number.isFinite(requested.longitude))
    return null
  return located.some(f => distanceKm(f, requested) <= PUBLISH_RADIUS_KM) ? requested : null
}

export function encodeGeohash5(latitude: number, longitude: number): string {
  let minLat = -90
  let maxLat = 90
  let minLon = -180
  let maxLon = 180
  let isLon = true
  let bit = 0
  let ch = 0
  let hash = ''

  while (hash.length < 5) {
    if (isLon) {
      const mid = (minLon + maxLon) / 2
      if (longitude >= mid) {
        ch = (ch << 1) | 1
        minLon = mid
      }
      else {
        ch = ch << 1
        maxLon = mid
      }
    }
    else {
      const mid = (minLat + maxLat) / 2
      if (latitude >= mid) {
        ch = (ch << 1) | 1
        minLat = mid
      }
      else {
        ch = ch << 1
        maxLat = mid
      }
    }
    isLon = !isLon
    bit += 1
    if (bit === 5) {
      hash += BASE32[ch]!
      bit = 0
      ch = 0
    }
  }
  return hash
}

function decodeGeohash(hash: string): { lat: number, lon: number, latErr: number, lonErr: number } {
  let minLat = -90
  let maxLat = 90
  let minLon = -180
  let maxLon = 180
  let isLon = true
  for (const c of hash.toLowerCase()) {
    const idx = BASE32.indexOf(c)
    if (idx === -1) continue
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (isLon) {
        const mid = (minLon + maxLon) / 2
        if (idx & mask) minLon = mid
        else maxLon = mid
      }
      else {
        const mid = (minLat + maxLat) / 2
        if (idx & mask) minLat = mid
        else maxLat = mid
      }
      isLon = !isLon
    }
  }
  return { lat: (minLat + maxLat) / 2, lon: (minLon + maxLon) / 2, latErr: (maxLat - minLat) / 2, lonErr: (maxLon - minLon) / 2 }
}

export function geohash5Neighborhood(hash: string): string[] {
  const { lat, lon, latErr, lonErr } = decodeGeohash(hash)
  const cells = new Set<string>()
  for (const dLat of [-latErr * 2, 0, latErr * 2]) {
    for (const dLon of [-lonErr * 2, 0, lonErr * 2]) {
      cells.add(encodeGeohash5(Math.max(-89.99, Math.min(89.99, lat + dLat)), lon + dLon))
    }
  }
  return [...cells]
}

function stripPii(text: string): string {
  return scrubSecretsFromString(text)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[redacted-phone]')
    .replace(/\b[A-Z]{1,3}-[A-Z]{1,2}\s?\d{2,4}\b/g, '[redacted-plate]')
    .trim()
    .slice(0, 260)
}

export function publishRegionalAdvisory(input: {
  /** The publishing holding. Never stored as such, only as an opaque tag. */
  farmId: number
  latitude: number
  longitude: number
  category: RegionalAdvisoryCategory
  severity: 'info' | 'warning' | 'critical'
  summary: string
  now?: Date
}): RegionalAdvisory {
  const now = input.now ?? new Date()
  const nowMs = now.getTime()
  const geohash5 = encodeGeohash5(input.latitude, input.longitude)
  const advisory: RegionalAdvisory = {
    advisoryId: `RWA-${randomBytes(5).toString('hex').toUpperCase()}`,
    geohash5,
    category: input.category,
    severity: input.severity,
    summary: stripPii(input.summary) || 'Regional agricultural advisory.',
    publishedAt: now.toISOString(),
    expiresAt: new Date(nowMs + SEVEN_DAYS_SEC * 1000).toISOString(),
  }
  const publisher = publisherTag(input.farmId)

  opsKvUpdate<StoredAdvisory[], void>(NS_REGIONAL, geohash5, (current) => {
    const live = (Array.isArray(current) ? current : []).filter(item => Date.parse(item.expiresAt) > nowMs)
    // The holding's own oldest advisories make room for its newest.
    const own = live.filter(item => item.publisher === publisher)
    const dropOwn = new Set(own.slice(PER_PUBLISHER_PER_CELL - 1).map(item => item.advisoryId))
    let next = [{ ...advisory, publisher }, ...live.filter(item => !dropOwn.has(item.advisoryId))]
    // A full cell drops the oldest advisory of whichever holding has the most there.
    while (next.length > CELL_CAPACITY) {
      const counts = new Map<string, number>()
      for (const item of next)
        counts.set(item.publisher ?? '', (counts.get(item.publisher ?? '') ?? 0) + 1)
      const busiest = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0]
      const oldest = next.map((item, index) => ({ item, index })).filter(({ item }) => (item.publisher ?? '') === busiest).pop()!
      next = next.filter((_, index) => index !== oldest.index)
    }
    return { value: next, ttlSeconds: SEVEN_DAYS_SEC, result: undefined }
  }, nowMs)
  return advisory
}

export function queryRegionalAdvisories(latitude: number, longitude: number, now = new Date()): {
  centerGeohash5: string
  cellsQueried: string[]
  advisories: RegionalAdvisory[]
} {
  const centerGeohash5 = encodeGeohash5(latitude, longitude)
  const cells = geohash5Neighborhood(centerGeohash5)
  const nowMs = now.getTime()
  const advisories: RegionalAdvisory[] = []

  for (const cell of cells) {
    const list = opsKvGet<StoredAdvisory[]>(NS_REGIONAL, cell, nowMs) ?? []
    for (const item of list) {
      if (new Date(item.expiresAt).getTime() > nowMs)
        advisories.push(publicView(item))
    }
  }

  advisories.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  return { centerGeohash5, cellsQueried: cells, advisories }
}
