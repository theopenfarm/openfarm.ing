/**
 * Where aerial photos come from: the survey authorities that publish theirs
 * as open data, asked through the same standard request (WMS 1.3.0).
 *
 * The hosts are fixed here, and a request carries a rectangle on the ground
 * and nothing else: no name, no holding, no account.
 */

export type GroundBox = [west: number, south: number, east: number, north: number]

export interface AerialSource {
  url: string
  layer: string
  /** Roughly the land it covers. Neighbours overlap, so more than one may be asked. */
  covers: GroundBox
  /** The credit its licence asks for, word for word. */
  credit: string
  licence: string
  licenceUrl: string
}

const CC_BY = { licence: 'CC BY 4.0', licenceUrl: 'https://creativecommons.org/licenses/by/4.0/' }
const DL_BY = { licence: 'dl-de/by-2-0', licenceUrl: 'https://www.govdata.de/dl-de/by-2-0' }

export const AERIAL_SOURCES: Readonly<Record<string, AerialSource>> = {
  'de-bw': { url: 'https://owsproxy.lgl-bw.de/owsproxy/ows/WMS_LGL-BW_ATKIS_DOP_20_C', layer: 'IMAGES_DOP_20_RGB', covers: [7.5, 47.5, 10.5, 49.8], credit: 'LGL, www.lgl-bw.de', ...DL_BY },
  'de-by': { url: 'https://geoservices.bayern.de/od/wms/dop/v1/dop20', layer: 'by_dop20c', covers: [8.9, 47.2, 13.9, 50.6], credit: 'Bayerische Vermessungsverwaltung, www.geodaten.bayern.de', ...CC_BY },
  'de-bb': { url: 'https://isk.geobasis-bb.de/mapproxy/dop20c/service/wms', layer: 'bebb_dop20c', covers: [11.2, 51.3, 14.8, 53.6], credit: '© GeoBasis-DE/LGB', ...DL_BY },
  'de-he': { url: 'https://www.gds-srv.hessen.de/cgi-bin/lika-services/ogc-free-images.ows', layer: 'he_dop20_rgb', covers: [7.7, 49.3, 10.3, 51.7], credit: 'Hessische Verwaltung für Bodenmanagement und Geoinformation', licence: 'dl-de/zero-2-0', licenceUrl: 'https://www.govdata.de/dl-de/zero-2-0' },
  'de-mv': { url: 'https://www.geodaten-mv.de/dienste/adv_dop', layer: 'mv_dop', covers: [10.5, 53, 14.5, 54.8], credit: '© GeoBasis-DE/M-V', ...CC_BY },
  'de-ni': { url: 'https://opendata.lgln.niedersachsen.de/doorman/noauth/dop_wms', layer: 'ni_dop20', covers: [6.6, 51.25, 11.65, 53.95], credit: 'LGLN', ...CC_BY },
  'de-nw': { url: 'https://www.wms.nrw.de/geobasis/wms_nw_dop', layer: 'nw_dop_rgb', covers: [5.8, 50.3, 9.5, 52.6], credit: 'Geobasis NRW', licence: 'dl-de/zero-2-0', licenceUrl: 'https://www.govdata.de/dl-de/zero-2-0' },
  'de-rp': { url: 'https://geo4.service24.rlp.de/wms/rp_dop20.fcgi', layer: 'rp_dop20', covers: [6.1, 48.9, 8.6, 51], credit: '©GeoBasis-DE / LVermGeoRP', ...DL_BY },
  'de-sh': { url: 'https://dienste.gdi-sh.de/WMS_SH_DOP20col_OpenGBD', layer: 'sh_dop20_rgb', covers: [7.8, 53.3, 11.4, 55.1], credit: '© GeoBasis-DE/LVermGeo SH', ...CC_BY },
  'de-sl': { url: 'https://geoportal.saarland.de/freewms/dop2020', layer: 'sl_dop2020', covers: [6.3, 49.1, 7.5, 49.7], credit: '© GeoBasis DE/LVGL-SL', licence: 'Open Data', licenceUrl: 'https://geoportal.saarland.de/' },
  'de-sn': { url: 'https://geodienste.sachsen.de/wms_geosn_dop-rgb/guest', layer: 'sn_dop_020', covers: [11.8, 50.1, 15.1, 51.7], credit: '© GeoSN', licence: 'Nutzungsbedingungen GeoSN', licenceUrl: 'https://geoportal.sachsen.de/nutzungsbedingungen.html' },
  'de-st': { url: 'https://www.geodatenportal.sachsen-anhalt.de/wss/service/ST_LVermGeo_DOP_WMS_OpenData/guest', layer: 'lsa_lvermgeo_dop20_2', covers: [10.5, 50.9, 13.2, 53.1], credit: '© GeoBasis-DE / LVermGeo ST', ...DL_BY },
  'de-th': { url: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP', layer: 'th_dop', covers: [9.8, 50.2, 12.7, 51.7], credit: '© GDI-Th', ...CC_BY },
  'nl': { url: 'https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0', layer: 'Actueel_orthoHR', covers: [3.3, 50.7, 7.3, 53.6], credit: 'Beeldmateriaal.nl', ...CC_BY },
  'be-vl': { url: 'https://geo.api.vlaanderen.be/OMWRGBMRVL/wms', layer: 'Ortho', covers: [2.5, 50.65, 5.95, 51.55], credit: 'Bron: Digitaal Vlaanderen', licence: 'Gratis hergebruik', licenceUrl: 'https://www.vlaanderen.be/digitaal-vlaanderen/onze-oplossingen/geografische-webdiensten/gebruiksrecht-en-privacyverklaring-geografische-webdiensten' },
  'ch': { url: 'https://wms.geo.admin.ch/', layer: 'ch.swisstopo.swissimage', covers: [5.9, 45.8, 10.5, 47.85], credit: '© swisstopo', licence: 'OGD', licenceUrl: 'https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices' },
  'fr': { url: 'https://data.geopf.fr/wms-r/wms', layer: 'HR.ORTHOIMAGERY.ORTHOPHOTOS', covers: [-5.2, 41.3, 9.6, 51.1], credit: '© IGN - BD ORTHO', licence: 'Licence Ouverte 2.0', licenceUrl: 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/' },
  'es': { url: 'https://www.ign.es/wms-inspire/pnoa-ma', layer: 'OI.OrthoimageCoverage', covers: [-9.4, 35.9, 4.4, 43.8], credit: 'PNOA cedido por © Instituto Geográfico Nacional', ...CC_BY },
}

export const PHOTO_WIDTH = 1600
export const PHOTO_HEIGHT = 1200
const MAX_PHOTO_BYTES = 6 * 1024 * 1024
const TIMEOUT_MS = 25_000
/**
 * Outside its land a service sends an empty sheet. Shrunk to a thumbnail
 * without loss, that is about 100 bytes, and even bare soil over 1000. The
 * photo's own size does not tell them apart: smooth soil compresses to almost
 * nothing too.
 */
const MIN_DETAIL_BYTES = 300

export type PhotoAnswer = { outcome: 'picture', source: string, bytes: Uint8Array } | { outcome: 'none' | 'failed' }
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** The authorities whose land holds the middle of this rectangle. */
export function sourcesFor([west, south, east, north]: GroundBox): string[] {
  const [lon, lat] = [(west + east) / 2, (south + north) / 2]
  return Object.entries(AERIAL_SOURCES)
    .filter(([, { covers }]) => lon >= covers[0] && lat >= covers[1] && lon <= covers[2] && lat <= covers[3])
    .map(([key]) => key)
}

export function photoRequest(source: AerialSource, [west, south, east, north]: GroundBox): string {
  const query = new URLSearchParams({
    service: 'WMS',
    version: '1.3.0',
    request: 'GetMap',
    layers: source.layer,
    styles: '',
    // Latitude comes first in this one.
    crs: 'EPSG:4326',
    bbox: [south, west, north, east].join(','),
    width: String(PHOTO_WIDTH),
    height: String(PHOTO_HEIGHT),
    format: 'image/jpeg',
  })
  return `${source.url}?${query}`
}

interface Photo { bytes: Uint8Array, detail: number }

/** One authority's photo, null when it has none of this place. Throws when it cannot be asked. */
async function photoFrom(source: AerialSource, box: GroundBox, get: FetchLike): Promise<Photo | null> {
  const answer = await get(photoRequest(source, box), { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'image/jpeg' } })
  if (!answer.ok || Number(answer.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES) {
    await answer.body?.cancel()
    throw new Error(`answered ${answer.status}`)
  }
  const bytes = new Uint8Array(await answer.arrayBuffer())
  if (bytes.length > MAX_PHOTO_BYTES || bytes[0] !== 0xFF || bytes[1] !== 0xD8 || bytes[2] !== 0xFF)
    throw new Error('did not answer with a JPEG')
  const detail = (await new Bun.Image(bytes).resize(32, 24).png().bytes()).length
  return detail < MIN_DETAIL_BYTES ? null : { bytes, detail }
}

/**
 * The photo of a rectangle. Near a border several authorities are asked, and
 * the photo with the most in it wins: one that ends at the border has less.
 */
export async function fetchPhoto(box: GroundBox, get: FetchLike = fetch): Promise<PhotoAnswer> {
  const keys = sourcesFor(box)
  const answers = await Promise.allSettled(keys.map(key => photoFrom(AERIAL_SOURCES[key]!, box, get)))
  let best: Photo & { source: string } | null = null
  for (const [i, answer] of answers.entries()) {
    if (answer.status === 'fulfilled' && answer.value && answer.value.detail > (best?.detail ?? 0))
      best = { ...answer.value, source: keys[i]! }
  }
  if (best)
    return { outcome: 'picture', source: best.source, bytes: best.bytes }
  return { outcome: answers.some(answer => answer.status === 'rejected') ? 'failed' : 'none' }
}
