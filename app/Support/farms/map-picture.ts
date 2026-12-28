import type { StaticMapView } from 'ts-maps/static'
import type { Position } from './fields'
import type { PublicLocation } from './location'
import type { MapTheme } from './map-style'
import { renderStaticMap, staticMapSvg, staticMapView } from 'ts-maps/static'
import { boundedFileCache } from '../bounded-file-cache'
import { MAP_PALETTES } from './map-style'
import { mapTile, tileJson } from './map-tiles'

/**
 * Maps drawn here with ts-maps, as SVG: one for a farm's page, one for the
 * directory. They are there with the page, in its colours and without a
 * script. The map that moves (`resources/maps/farm-map.ts`) takes their place
 * when somebody touches one. The pins are HTML over the picture, placed with
 * `spotOn`.
 */

export interface Frame { width: number, height: number, padding: number, maxZoom: number }

export const FARM_FRAME: Frame = { width: 720, height: 460, padding: 40, maxZoom: 13 }
export const DIRECTORY_FRAME: Frame = { width: 640, height: 720, padding: 70, maxZoom: 11 }

const cache = boundedFileCache('map-pictures', 60 * 1024 * 1024)
/** Counts up when the drawing changes, so no picture from before is served. */
const DRAWING = 3

/** Zoomed out this far, buildings and lanes are less than a pixel and only make the file large. */
const FAR = 9
const DETAILS = new Set(['building', 'building-footprint', 'poi', 'road-path', 'road-rail', 'road-minor', 'road-minor-casing', 'road-label', 'waterway', 'landuse', 'landcover'])

/** The view that shows these places, or null for none. */
export function viewOf(places: readonly Position[], frame: Frame): StaticMapView | null {
  return staticMapView(places.map(place => ({ lat: place.latitude, lng: place.longitude })), frame.width, frame.height, frame.padding, frame.maxZoom)
}

export function farmView(location: PublicLocation): StaticMapView | null {
  return viewOf([location], location.precision === 'exact' ? FARM_FRAME : { ...FARM_FRAME, maxZoom: 11 })
}

const EARTH = 40_075_016.686
const mercator = (latitude: number): number => (1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2

/** Where a place lies on the picture, in percent of its width and height, so it holds at any size. */
export function spotOn(view: StaticMapView, frame: Frame, place: Position): { left: number, top: number } {
  const percent = (value: number): number => Math.round(value * 1e4) / 100
  return {
    left: percent(((place.longitude + 180) / 360 - view.left) * view.scale / frame.width),
    top: percent((mercator(place.latitude) - view.top) * view.scale / frame.height),
  }
}

/** The width of a circle on the ground, in percent of the picture's width. */
export function widthOn(view: StaticMapView, frame: Frame, location: PublicLocation): number {
  return Math.round(location.radius * 2 / (EARTH * Math.cos(location.latitude * Math.PI / 180)) * view.scale / frame.width * 1e4) / 100
}

let styles: typeof import('ts-maps')['styles'] | null = null
const drawing = new Map<string, Promise<string | null>>()

async function draw(view: StaticMapView, frame: Frame, theme: MapTheme): Promise<string | null> {
  // The library brings the whole map along with its styles, so only a server that draws loads it.
  styles ??= (await import('ts-maps')).styles
  const origin = 'https://openfarm.ing'
  const style = styles[theme]({ url: `${origin}/api/farm-map/tiles.json`, palette: MAP_PALETTES[theme] })
  const far = Math.log2(view.scale / 512) < FAR
  let missing = 0
  const map = await renderStaticMap({
    style: { ...style, layers: (style.layers ?? []).filter(layer => !far || !DETAILS.has(layer.id)) },
    width: frame.width,
    height: frame.height,
    view,
    fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    fetch: async (url) => {
      const tile = /\/tiles\/(\d+)\/(\d+)\/(\d+)$/.exec(new URL(url).pathname)
      if (!tile)
        return Response.json(tileJson(origin))
      const bytes = await mapTile(Number(tile[1]), Number(tile[2]), Number(tile[3]))
      if (!bytes)
        missing++
      return bytes ? new Response(bytes) : new Response(null, { status: 503 })
    },
  })
  // A map with holes in it is not worth keeping, or showing.
  return map.tiles > 0 && missing === 0 ? staticMapSvg(map, frame.width, frame.height) : null
}

/** The map under the pins, or null when its tiles are not to be had. */
export async function mapPicture(view: StaticMapView, frame: Frame, theme: MapTheme): Promise<string | null> {
  const key = [DRAWING, theme, frame.width, frame.height, view.left.toFixed(7), view.top.toFixed(7), Math.round(view.scale)].join('/')
  const kept = await cache.read(key)
  if (kept)
    return new TextDecoder().decode(Bun.gunzipSync(kept))
  let work = drawing.get(key)
  if (!work) {
    work = draw(view, frame, theme).then(async (svg) => {
      if (svg)
        await cache.write(key, Bun.gzipSync(new TextEncoder().encode(svg)))
      return svg
    }).catch(() => null).finally(() => drawing.delete(key))
    drawing.set(key, work)
  }
  return work
}
