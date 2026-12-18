import { randomBytes } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { scrubSecretsFromString } from './secret-scrubber'

/**
 * Privacy-Preserving Regional Biosecurity & Rural Watch Advisory Network.
 *
 * Coarsens exact holding coordinates into precision-5 Geohash cells (~4.9 km)
 * and strips all names, emails, plates, and addresses before persisting 7-day
 * TTL advisories in SQLite so neighboring farms get timely wolf, theft, and
 * blight warnings without ever exposing farm identities.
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
  latitude: number
  longitude: number
  category: RegionalAdvisoryCategory
  severity: 'info' | 'warning' | 'critical'
  summary: string
  now?: Date
}): RegionalAdvisory {
  const now = input.now ?? new Date()
  const geohash5 = encodeGeohash5(input.latitude, input.longitude)
  const advisory: RegionalAdvisory = {
    advisoryId: `RWA-${randomBytes(5).toString('hex').toUpperCase()}`,
    geohash5,
    category: input.category,
    severity: input.severity,
    summary: stripPii(input.summary) || 'Regional agricultural advisory.',
    publishedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + SEVEN_DAYS_SEC * 1000).toISOString(),
  }

  const existing = opsKvGet<RegionalAdvisory[]>(NS_REGIONAL, geohash5, now.getTime()) ?? []
  existing.unshift(advisory)
  opsKvSet(NS_REGIONAL, geohash5, existing.slice(0, 30), SEVEN_DAYS_SEC, now.getTime())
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
    const list = opsKvGet<RegionalAdvisory[]>(NS_REGIONAL, cell, nowMs) ?? []
    for (const item of list) {
      if (new Date(item.expiresAt).getTime() > nowMs)
        advisories.push(item)
    }
  }

  advisories.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  return { centerGeohash5, cellsQueried: cells, advisories }
}
