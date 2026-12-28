import type { MapTheme } from '../../app/Support/farms/map-style'
import { Circle, DivIcon, Map as TsMap, Marker, styles } from 'ts-maps'
import { MAP_PALETTES } from '../../app/Support/farms/map-style'

/**
 * The farm map that moves, drawn by ts-maps. Built on its own into
 * `public/farm-map.js` (`bun scripts/build-farm-map.ts`) because it is large:
 * a page loads it only when somebody asks for a map, and shows the drawn
 * picture until then. `resources/functions/farm-map.ts` does the asking.
 */

export interface MapPin {
  latitude: number
  longitude: number
  /** What the pin says: a number that matches the list, or nothing. */
  mark: string
  name: string
  detail: string
  href: string
}

export interface FarmMapOptions {
  pins: MapPin[]
  /** Metres around the one pin that the farm lies in, instead of a point. */
  radius?: number
  locale: string
  theme: MapTheme
  hints: { wheel: string, touch: string }
  /** Set for the editor, whose one pin can be dragged. Told where it was dropped. */
  onMove?: (latitude: number, longitude: number) => void
  /** How close to start on a single pin. */
  zoom?: number
  /** The page around the map says where its data is from, so the map does not say it again. */
  credited?: boolean
}

export interface FarmMapHandle {
  /** Put the one pin of the editor somewhere else. */
  place: (latitude: number, longitude: number) => void
  remove: () => void
}

/** Farms are not looked at more closely than their lane. */
const MAX_ZOOM = 17

function popupFor(pin: MapPin): HTMLElement {
  // Built from nodes and never from a string: a farm chooses its own name.
  const box = document.createElement('div')
  const name = document.createElement(pin.href ? 'a' : 'strong')
  name.textContent = pin.name
  if (pin.href)
    name.setAttribute('href', pin.href)
  name.className = 'farm-map-name'
  box.append(name)
  if (pin.detail) {
    const detail = document.createElement('p')
    detail.textContent = pin.detail
    detail.className = 'farm-map-detail'
    box.append(detail)
  }
  return box
}

export function openFarmMap(element: HTMLElement, options: FarmMapOptions): FarmMapHandle {
  const { pins } = options
  const map = new TsMap(element, {
    center: [pins[0]?.latitude ?? 51.2, pins[0]?.longitude ?? 10.4],
    zoom: options.zoom ?? (pins.length === 1 ? (options.radius ? 11 : 13) : 5),
    maxZoom: MAX_ZOOM,
    locale: options.locale,
    theme: options.theme,
    attributionControl: !options.credited,
    cooperativeGestures: { wheelHint: options.hints.wheel, touchHint: options.hints.touch },
    style: styles[options.theme]({ url: `${location.origin}/api/farm-map/tiles.json`, palette: MAP_PALETTES[options.theme] }),
  })
  if (pins.length > 1)
    map.fitBounds(pins.map(pin => [pin.latitude, pin.longitude]) as never, { padding: 48, maxZoom: 12, animate: false } as never)

  const markers = pins.map((pin) => {
    const face = document.createElement('span')
    face.className = 'map-pin'
    face.textContent = pin.mark
    const marker = new Marker([pin.latitude, pin.longitude], {
      icon: new DivIcon({ html: face, className: 'farm-map-marker', iconSize: [34, 42], iconAnchor: [17, 40], popupAnchor: [0, -36] }),
      title: pin.name,
      alt: pin.name,
      draggable: Boolean(options.onMove),
      riseOnHover: true,
    })
    if (options.radius)
      new Circle([pin.latitude, pin.longitude], { radius: options.radius, className: 'farm-map-area', interactive: false } as never).addTo(map)
    else
      marker.addTo(map)
    if (!options.onMove && !options.radius)
      marker.bindPopup(popupFor(pin))
    return marker
  })

  const { onMove } = options
  const [first] = markers
  if (onMove && first) {
    const tell = (): void => {
      const { lat, lng } = first.getLatLng()
      onMove(lat, lng)
    }
    first.on('dragend', tell)
    // Easier than dragging across the country, and the only way with a keyboard-driven pointer.
    map.on('click', (event: { latlng: { lat: number, lng: number } }) => {
      first.setLatLng(event.latlng)
      tell()
    })
  }

  return {
    place(latitude, longitude) {
      first?.setLatLng([latitude, longitude])
      map.setView([latitude, longitude], 14)
    },
    remove: () => map.remove(),
  }
}
