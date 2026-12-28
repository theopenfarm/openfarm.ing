import type { Frame } from './map-picture'
import type { FarmPlace, FarmProfileRecord } from './profiles'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { DIRECTORY_FRAME, FARM_FRAME, farmView, spotOn, viewOf, widthOn } from './map-picture'

/** What `partials/farm-map.stx` needs to show a map. */

export interface MapPage {
  frame: Frame
  /** The drawn map in the light and in the dark colours. */
  light: string
  dark: string
  spots: { left: number, top: number, mark: string, name: string, href: string }[]
  circle: { left: number, top: number, width: number } | null
  /** The same pins for the map that moves. */
  pins: { latitude: number, longitude: number, mark: string, name: string, detail: string, href: string }[]
  radius: number
  script: string
  styles: string
}

const versions = new Map<string, string>()

/** A public file with its content's hash in the address, so browsers may keep it for good. */
function versioned(file: string): string {
  let version = versions.get(file)
  if (!version) {
    version = createHash('sha256').update(readFileSync(join(process.cwd(), 'public', file))).digest('hex').slice(0, 10)
    versions.set(file, version)
  }
  return `/${file}?v=${version}`
}

export function mapAssets(): { script: string, styles: string } {
  return { script: versioned('farm-map.js'), styles: versioned('farm-map.css') }
}

/** The map on a farm's own page. */
export function farmMap(farm: Pick<FarmProfileRecord, 'slug' | 'name' | 'location'>): MapPage | null {
  const view = farm.location ? farmView(farm.location) : null
  if (!farm.location || !view)
    return null
  const spot = spotOn(view, FARM_FRAME, farm.location)
  const area = farm.location.radius > 0
  // The place is in the address, so a farm that moves its pin gets another picture at once.
  const src = `/api/farm-profiles/${farm.slug}/map.svg?at=${farm.location.latitude},${farm.location.longitude}`
  return {
    frame: FARM_FRAME,
    light: src,
    dark: `${src}&theme=dark`,
    spots: area ? [] : [{ ...spot, mark: '', name: farm.name, href: '' }],
    circle: area ? { ...spot, width: widthOn(view, FARM_FRAME, farm.location) } : null,
    pins: [{ latitude: farm.location.latitude, longitude: farm.location.longitude, mark: '', name: farm.name, detail: '', href: '' }],
    radius: farm.location.radius,
    ...mapAssets(),
  }
}

/** The map beside the results of a search. `marks` are the numbers of the farms on this page of the list, `query` the search as in the address. */
export function directoryMap(places: readonly FarmPlace[], marks: ReadonlyMap<string, number>, query: string, detail: (place: FarmPlace) => string): MapPage | null {
  const view = viewOf(places.map(place => place.location), DIRECTORY_FRAME)
  if (!view)
    return null
  const version = createHash('sha256').update(`${view.left}/${view.top}/${view.scale}`).digest('hex').slice(0, 8)
  const src = `/api/farm-map/overview.svg?${query ? `${query}&` : ''}at=${version}`
  const pins = places.map(place => ({
    latitude: place.location.latitude,
    longitude: place.location.longitude,
    mark: String(marks.get(place.slug) ?? ''),
    name: place.name,
    detail: detail(place),
    href: `/farms/${place.slug}`,
  }))
  // Those on this page of the list last, so they lie on top.
  const order = [...pins].sort((a, b) => Number(Boolean(a.mark)) - Number(Boolean(b.mark)))
  return {
    frame: DIRECTORY_FRAME,
    light: src,
    dark: `${src}&theme=dark`,
    spots: order.map(pin => ({ ...spotOn(view, DIRECTORY_FRAME, pin), mark: pin.mark, name: pin.name, href: pin.href })),
    circle: null,
    pins,
    radius: 0,
    ...mapAssets(),
  }
}
