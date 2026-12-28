import type { Frame } from '../../Support/farms/map-picture'
import type { StaticMapView } from 'ts-maps/static'
import { Action } from '@stacksjs/actions'
import { coverArt } from '../../Support/farms/cover-art'
import { DIRECTORY_FRAME, FARM_FRAME, farmView, mapPicture, viewOf } from '../../Support/farms/map-picture'
import { mapTile, tileJson } from '../../Support/farms/map-tiles'
import { readFarmSearch, searchFarms } from '../../Support/farms/profiles'
import { PRIVATE_JSON, visibleFarm } from '../../Support/farms/request'

/** The maps and drawings on the farm pages. */

const missing = () => Response.json({ ok: false, message: 'Not found.' }, { status: 404, headers: PRIVATE_JSON })
const away = () => Response.json({ ok: false, message: 'The map is not available right now.' }, { status: 503, headers: { ...PRIVATE_JSON, 'Retry-After': '60' } })

function svg(content: string, cache: string): Response {
  return new Response(content, { headers: { 'Cache-Control': cache, 'Content-Type': 'image/svg+xml; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'default-src \'none\'; style-src \'unsafe-inline\'; sandbox' } })
}

async function picture(view: StaticMapView | null, frame: Frame, theme: unknown, cache: string): Promise<Response> {
  const drawn = view ? await mapPicture(view, frame, theme === 'dark' ? 'dark' : 'light') : null
  return drawn ? svg(drawn, cache) : away()
}

/** `GET /api/farm-profiles/{slug}/map.svg`, `?theme=dark` for the dark one. */
export const FarmMapPictureAction = new Action({
  name: 'FarmMapPictureAction',
  description: 'Draw the map around a farm',
  method: 'GET',

  async handle(request: RequestInstance) {
    const found = await visibleFarm(request)
    if (!found?.farm.location)
      return missing()
    return picture(farmView(found.farm.location), FARM_FRAME, request.get('theme'), found.published ? 'public, max-age=3600' : 'private, no-store')
  },
})

/** `GET /api/farm-map/overview.svg`: the map under the pins of a search, which takes the same words as `/farm-profiles`. */
export const FarmOverviewMapAction = new Action({
  name: 'FarmOverviewMapAction',
  description: 'Draw the map around the farms a search finds',
  method: 'GET',

  async handle(request: RequestInstance) {
    const { places } = await searchFarms(readFarmSearch(key => request.get(key)))
    return places.length > 0
      ? picture(viewOf(places.map(place => place.location), DIRECTORY_FRAME), DIRECTORY_FRAME, request.get('theme'), 'public, max-age=3600')
      : missing()
  },
})

/** `GET /api/farm-profiles/{slug}/cover.svg`: a drawn landscape for a farm without a cover photo. */
export const FarmCoverArtAction = new Action({
  name: 'FarmCoverArtAction',
  description: 'Draw a landscape for a farm that has no cover photo',
  method: 'GET',

  async handle(request: RequestInstance) {
    const found = await visibleFarm(request)
    return found ? svg(coverArt(found.farm), found.published ? 'public, max-age=3600' : 'private, no-store') : missing()
  },
})

/** `GET /api/farm-map/tiles.json` */
export const FarmMapTilesAction = new Action({
  name: 'FarmMapTilesAction',
  description: 'Say where the tiles of the farm map are',
  method: 'GET',

  async handle() {
    return Response.json(tileJson(''), { headers: { 'Cache-Control': 'public, max-age=3600' } })
  },
})

/** `GET /api/farm-map/tiles/{z}/{x}/{y}` */
export const FarmMapTileAction = new Action({
  name: 'FarmMapTileAction',
  description: 'Pass on one tile of the farm map',
  method: 'GET',

  async handle(request: RequestInstance) {
    const [z, x, y] = ['z', 'x', 'y'].map(name => /^\d{1,5}$/.test(String(request.getParam(name))) ? Number(request.getParam(name)) : -1)
    const tile = await mapTile(z!, x!, y!)
    return tile
      ? new Response(tile, { headers: { 'Cache-Control': 'public, max-age=604800', 'Content-Type': 'application/vnd.mapbox-vector-tile', 'Content-Encoding': 'gzip', 'X-Content-Type-Options': 'nosniff' } })
      : missing()
  },
})
