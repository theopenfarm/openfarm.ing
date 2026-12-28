import { boundedFileCache } from '../bounded-file-cache'

/**
 * The map under a farm's pin: OpenStreetMap data as vector tiles from
 * OpenFreeMap, which is free, needs no key and allows this.
 *
 * The browser gets them from here and not from there, so that looking at a
 * farm tells nobody else which farm somebody is looking at.
 */

const HOST = 'https://tiles.openfreemap.org/'
export const TILE_SOURCE = `${HOST}planet`
const MAX_ZOOM = 14
const MAX_TILE_BYTES = 4 * 1024 * 1024
/** Where the farms are. Closer views of anywhere else are not ours to serve. */
const BOUNDS = { west: -12, south: 34, east: 33, north: 72 }

const cache = boundedFileCache('map-tiles', 160 * 1024 * 1024)

export type TileFetch = (url: string) => Promise<Response>
let request: TileFetch = url => fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' })
let source: { template: string, version: string, at: number } | null = null
let failedAt = 0
const underway = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>()

/** For tests: answer tile requests from `fetch`, or from the network again. */
export function useTileFetch(replacement: TileFetch | null): void {
  request = replacement ?? (url => fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' }))
  source = null
  failedAt = 0
  underway.clear()
}

/** The address of the current tiles: they are published anew every week, each time under another one. */
async function currentSource(now = Date.now()): Promise<{ template: string, version: string } | null> {
  if (source && now - source.at < 12 * 3_600_000)
    return source
  // While the service is away, ask again after half a minute and not for every tile.
  if (now - failedAt < 30_000)
    return source
  try {
    const response = await request(TILE_SOURCE)
    const template = response.ok ? (await response.json() as { tiles?: unknown[] }).tiles?.[0] : null
    if (typeof template !== 'string' || !template.startsWith(HOST) || !['{z}', '{x}', '{y}'].every(part => template.includes(part)))
      throw new Error('no tile address')
    source = { template, version: template.slice(HOST.length).replace(/\/?\{z\}.*/, ''), at: now }
  }
  catch {
    failedAt = now
  }
  return source
}

const longitudeOf = (x: number, z: number): number => x / 2 ** z * 360 - 180
const latitudeOf = (y: number, z: number): number => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** z))) * 180 / Math.PI

/** Whether there is such a tile, and it is one of the part of the world we show. */
export function isServedTile(z: number, x: number, y: number): boolean {
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > MAX_ZOOM || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z)
    return false
  return z <= 4 || (longitudeOf(x + 1, z) > BOUNDS.west && longitudeOf(x, z) < BOUNDS.east && latitudeOf(y, z) > BOUNDS.south && latitudeOf(y + 1, z) < BOUNDS.north)
}

/**
 * A tile, compressed with gzip; empty where the map has nothing. Null when it
 * is not to be had right now.
 */
export async function mapTile(z: number, x: number, y: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!isServedTile(z, x, y))
    return null
  const current = await currentSource()
  if (!current)
    return null
  const key = `${current.version}/${z}/${x}/${y}`
  const waiting = underway.get(key)
  if (waiting)
    return waiting
  const work = (async () => {
    const kept = await cache.read(key)
    if (kept)
      return kept
    try {
      const response = await request(current.template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)))
      if (response.status !== 204 && !response.ok)
        return null
      const bytes = response.status === 204 ? new Uint8Array() : new Uint8Array(await response.arrayBuffer())
      if (bytes.length > MAX_TILE_BYTES)
        return null
      // Some servers hand out the stored gzip without saying so.
      const packed = bytes[0] === 0x1F && bytes[1] === 0x8B ? bytes : new Uint8Array(Bun.gzipSync(bytes))
      await cache.write(key, packed)
      return packed
    }
    catch {
      return null
    }
  })().finally(() => underway.delete(key))
  underway.set(key, work)
  return work
}

/** What a map asks first: where its tiles are. */
export function tileJson(origin: string): Record<string, unknown> {
  return {
    tilejson: '3.0.0',
    tiles: [`${origin}/api/farm-map/tiles/{z}/{x}/{y}`],
    minzoom: 0,
    maxzoom: MAX_ZOOM,
    bounds: [BOUNDS.west, BOUNDS.south, BOUNDS.east, BOUNDS.north],
    attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }
}
