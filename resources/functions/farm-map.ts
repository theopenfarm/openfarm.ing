import type { FarmMapHandle, FarmMapOptions, MapPin } from '../maps/farm-map'

/**
 * What the farm pages do with their maps in the browser. The map that moves
 * is large, so it is loaded only when somebody asks for it; until then, and
 * without JavaScript, the page shows a drawn picture with links as pins.
 */

interface MapModule { openFarmMap: (element: HTMLElement, options: FarmMapOptions) => FarmMapHandle }

let stylesheet: Promise<void> | null = null

/** The address holds the version, so a page never gets an older map than it was written for. */
async function loadMap(script: string, styles: string): Promise<MapModule> {
  stylesheet ??= new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = styles
    link.onload = () => resolve()
    link.onerror = () => {
      stylesheet = null
      link.remove()
      reject(new Error('no styles'))
    }
    document.head.append(link)
  })
  const [module] = await Promise.all([import(script) as Promise<MapModule>, stylesheet])
  return module
}

function readPins(box: HTMLElement): MapPin[] {
  try {
    const pins: unknown = JSON.parse(box.dataset.pins ?? '[]')
    return Array.isArray(pins) ? pins as MapPin[] : []
  }
  catch {
    return []
  }
}

/** "Move and zoom the map" under each `[data-farm-map]`, which takes the picture's place. */
export function mountFarmMaps(): () => void {
  const cleanups: (() => void)[] = []
  for (const box of Array.from(document.querySelectorAll<HTMLElement>('[data-farm-map]'))) {
    const button = box.querySelector<HTMLButtonElement>('[data-farm-map-open]')
    const still = box.querySelector<HTMLElement>('.farm-map-still')
    const status = box.querySelector<HTMLElement>('[data-farm-map-status]')
    const pins = readPins(box)
    if (!button || !still || !status || pins.length === 0)
      continue
    button.hidden = false
    let handle: FarmMapHandle | null = null
    const open = async (): Promise<void> => {
      button.disabled = true
      status.textContent = ''
      try {
        const { openFarmMap } = await loadMap(box.dataset.script ?? '', box.dataset.styles ?? '')
        const live = document.createElement('div')
        live.className = 'farm-map-live'
        live.style.height = `${Math.round(still.getBoundingClientRect().height)}px`
        still.hidden = true
        still.after(live)
        handle = openFarmMap(live, {
          pins,
          credited: true,
          radius: Number(box.dataset.radius) || 0,
          locale: document.documentElement.lang || 'en',
          theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          hints: { wheel: box.dataset.wheel ?? '', touch: box.dataset.touch ?? '' },
        })
        button.hidden = true
        // The button is gone, so a keyboard goes on from the map.
        live.tabIndex = 0
        live.focus({ preventScroll: true })
      }
      catch {
        still.hidden = false
        box.querySelector('.farm-map-live')?.remove()
        button.disabled = false
        status.textContent = status.dataset.failed ?? ''
      }
    }
    button.addEventListener('click', open)
    cleanups.push(() => {
      button.removeEventListener('click', open)
      handle?.remove()
    })
  }
  return () => cleanups.forEach(cleanup => cleanup())
}

/** The editor's map: the pin and the two number fields of the form follow each other. */
export function mountFarmMapEditor(): () => void {
  const box = document.querySelector<HTMLElement>('[data-farm-map-editor]')
  const button = box?.querySelector<HTMLButtonElement>('[data-farm-map-open]')
  const status = box?.querySelector<HTMLElement>('[data-farm-map-status]')
  const latitude = box?.querySelector<HTMLInputElement>('input[name="latitude"]')
  const longitude = box?.querySelector<HTMLInputElement>('input[name="longitude"]')
  if (!box || !button || !status || !latitude || !longitude)
    return () => {}
  button.hidden = false
  let handle: FarmMapHandle | null = null
  const typed = (): [number, number] | null => {
    const place: [number, number] = [Number.parseFloat(latitude.value.replace(',', '.')), Number.parseFloat(longitude.value.replace(',', '.'))]
    return place.every(Number.isFinite) && Math.abs(place[0]) <= 85 && Math.abs(place[1]) <= 180 ? place : null
  }
  const open = async (): Promise<void> => {
    button.disabled = true
    status.textContent = ''
    try {
      const { openFarmMap } = await loadMap(box.dataset.script ?? '', box.dataset.styles ?? '')
      const live = document.createElement('div')
      live.className = 'farm-map-live farm-map'
      live.style.height = '26rem'
      button.after(live)
      const place = typed()
      // The middle of Germany, from far enough away to find any farm in.
      const [lat, lng] = place ?? [51.2, 10.4]
      handle = openFarmMap(live, {
        pins: [{ latitude: lat, longitude: lng, mark: '', name: box.dataset.name ?? '', detail: '', href: '' }],
        zoom: place ? 14 : 5,
        locale: document.documentElement.lang || 'en',
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        hints: { wheel: box.dataset.wheel ?? '', touch: box.dataset.touch ?? '' },
        onMove(newLatitude, newLongitude) {
          latitude.value = newLatitude.toFixed(5)
          longitude.value = newLongitude.toFixed(5)
        },
      })
      button.hidden = true
    }
    catch {
      box.querySelector('.farm-map-live')?.remove()
      button.disabled = false
      status.textContent = status.dataset.failed ?? ''
    }
  }
  const follow = (): void => {
    const place = typed()
    if (place)
      handle?.place(...place)
  }
  button.addEventListener('click', open)
  latitude.addEventListener('change', follow)
  longitude.addEventListener('change', follow)
  return () => {
    button.removeEventListener('click', open)
    latitude.removeEventListener('change', follow)
    longitude.removeEventListener('change', follow)
    handle?.remove()
  }
}

/** Kilometres between two places on the ground. */
export function kilometres(a: readonly [number, number], b: readonly [number, number]): number {
  const rad = Math.PI / 180
  const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The nearest farms to a place, with how far they are. */
export function nearestPins(pins: readonly MapPin[], from: readonly [number, number], count = 5): { pin: MapPin, km: number }[] {
  return pins.map(pin => ({ pin, km: kilometres(from, [pin.latitude, pin.longitude]) })).sort((a, b) => a.km - b.km).slice(0, count)
}

/** "Farms near me": the browser compares its own position with the pins on the page and sends it nowhere. */
export function mountNearMe(): () => void {
  const box = document.querySelector<HTMLElement>('[data-near]')
  const button = box?.querySelector<HTMLButtonElement>('[data-near-open]')
  const list = box?.querySelector<HTMLOListElement>('[data-near-list]')
  const panel = box?.querySelector<HTMLElement>('[data-near-panel]')
  const status = box?.querySelector<HTMLElement>('[data-near-status]')
  const pins = box ? readPins(box) : []
  if (!box || !button || !list || !panel || !status || pins.length === 0 || !('geolocation' in navigator))
    return () => {}
  box.hidden = false
  const label = (km: number): string => (box.dataset.distance ?? '{km} km').replace('{km}', km < 10 ? km.toLocaleString(document.documentElement.lang || 'en', { maximumFractionDigits: 1 }) : String(Math.round(km)))
  const find = (): void => {
    button.disabled = true
    status.textContent = ''
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      button.disabled = false
      list.replaceChildren(...nearestPins(pins, [coords.latitude, coords.longitude]).map(({ pin, km }) => {
        const item = document.createElement('li')
        const link = document.createElement('a')
        link.href = pin.href
        link.textContent = pin.name
        const far = document.createElement('span')
        far.textContent = label(km)
        item.append(link, ' ', far)
        return item
      }))
      panel.hidden = false
    }, () => {
      button.disabled = false
      status.textContent = status.dataset.denied ?? ''
    }, { maximumAge: 600_000, timeout: 15_000 })
  }
  button.addEventListener('click', find)
  return () => button.removeEventListener('click', find)
}
