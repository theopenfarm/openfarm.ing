import { fakeGeocodingDriver, Geocoder } from '@stacksjs/maps'
import { useTileFetch } from '../../app/Support/farms/map-tiles'

/** A handful of places for the address search, so a test asks nobody. */
export function fakePlaces(): ReturnType<typeof fakeGeocodingDriver> {
  const place = (id: string, text: string, lat: number, lng: number, placeType: 'address' | 'place') => ({ id, result: { text, center: { lat, lng }, placeType } })
  const driver = fakeGeocodingDriver([
    place('anger', 'Am Anger 4, 85653 Aying', 47.97123, 11.78456, 'address'),
    place('aying', '85653 Aying, Bayern', 47.9703, 11.7806, 'place'),
    place('erding', 'Erding, Bayern', 48.3064, 11.9076, 'place'),
    place('usingen', 'Usingen, Hessen', 50.3345, 8.5369, 'place'),
  ] as Parameters<typeof fakeGeocodingDriver>[0])
  Geocoder.use(driver)
  return driver
}

/** A vector tile that is all water: one layer with one square. */
const WATER = new Uint8Array([0x1A, 0x20, 0x0A, 0x05, ...new TextEncoder().encode('water'), 0x12, 0x12, 0x18, 0x03, 0x22, 0x0E, 0x09, 0x00, 0x00, 0x1A, 0x80, 0x40, 0x00, 0x00, 0x80, 0x40, 0xFF, 0x3F, 0x00, 0x0F, 0x28, 0x80, 0x20, 0x78, 0x02])

/** Map tiles without a network: water everywhere. */
export function fakeTiles(): void {
  useTileFetch(async url => url.endsWith('/planet')
    ? Response.json({ tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] })
    : new Response(WATER))
}
