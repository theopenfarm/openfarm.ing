import type { LonLat } from '../geospatial/buffer-zones'
import { AssessmentRefusal } from '../assessment-refusal'
import { parseStrictFiniteNumber } from '../validation-guards'

/**
 * EUROCAE ED-269 European U-Space UAS Geographical Zone Parser & Verifier.
 *
 * Evaluates holding parcels or flight coordinates against ED-269 airspace
 * GeoJSON zones (`PROHIBITED`, `REQ_AUTHORISATION`, `CONDITIONAL`) covering
 * airports, Naturschutzgebiete, hospitals, and temporary NOTAM restrictions.
 */

export interface Ed269ZoneFeature {
  identifier: string
  name: string
  restriction: 'PROHIBITED' | 'REQ_AUTHORISATION' | 'CONDITIONAL' | 'NO_RESTRICTION'
  upperLimitM?: number
  reason?: string
  polygon: LonLat[]
}

export interface UspaceAirspaceVerdict {
  flightPermittedWithoutExtraClearance: boolean
  status: 'CLEAR' | 'REQ_AUTHORISATION' | 'PROHIBITED'
  maxAglMeters: number
  intersectingZones: Array<{
    identifier: string
    name: string
    restriction: Ed269ZoneFeature['restriction']
    reason: string
  }>
}

function pointInRing(pt: LonLat, ring: readonly LonLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]
    const yi = ring[i]![1]
    const xj = ring[j]![0]
    const yj = ring[j]![1]
    const intersects = ((yi > pt[1]) !== (yj > pt[1]))
      && (pt[0] < ((xj - xi) * (pt[1] - yi)) / ((yj - yi) || 1e-12) + xi)
    if (intersects)
      inside = !inside
  }
  return inside
}

const RESTRICTIONS = ['PROHIBITED', 'REQ_AUTHORISATION', 'CONDITIONAL', 'NO_RESTRICTION'] as const
export const MAX_ED269_ZONES = 200
const MAX_ZONE_POINTS = 500

function readablePoint(point: unknown): LonLat | null {
  if (!Array.isArray(point) || point.length < 2)
    return null
  const lon = parseStrictFiniteNumber(point[0], { min: -180, max: 180 })
  const lat = parseStrictFiniteNumber(point[1], { min: -90, max: 90 })
  return lon === null || lat === null ? null : [lon, lat]
}

/**
 * The zones of an ED-269 document. A zone that cannot be read is refused and
 * not skipped: the flight could be inside it and would be told it is clear.
 */
export function parseEd269Zones(rawJson: unknown): Ed269ZoneFeature[] {
  let obj: any = rawJson
  try {
    if (typeof rawJson === 'string')
      obj = JSON.parse(rawJson)
  }
  catch {
    throw new AssessmentRefusal('The airspace zones are not readable JSON.')
  }
  const list: any[] | null = Array.isArray(obj?.features) ? obj.features : Array.isArray(obj) ? obj : null
  if (!list || list.length === 0 || list.length > MAX_ED269_ZONES)
    throw new AssessmentRefusal(`Give 1 to ${MAX_ED269_ZONES} airspace zones to check against. Without one nothing can be called clear.`)

  return list.flatMap((item, index): Ed269ZoneFeature[] => {
    const identifier = String(item?.identifier ?? item?.properties?.identifier ?? `ZONE-${index + 1}`)
    const restriction = String(item?.restriction ?? item?.properties?.restriction ?? 'CONDITIONAL').toUpperCase() as Ed269ZoneFeature['restriction']
    // ED-269 gives a zone a list of volumes; GeoJSON gives it one geometry.
    const volumes: any[] = Array.isArray(item?.geometry) ? item.geometry : [item?.geometry]
    if (volumes.length === 0)
      throw new AssessmentRefusal(`Zone ${identifier} has no outline, so the flight cannot be checked against it.`)
    return volumes.map((volume) => {
      const ring = volume?.horizontalProjection?.coordinates?.[0] ?? volume?.coordinates?.[0] ?? item?.polygon
      const polygon = Array.isArray(ring) && ring.length >= 3 && ring.length <= MAX_ZONE_POINTS ? ring.map(readablePoint) : []
      if (polygon.length === 0 || polygon.includes(null))
        throw new AssessmentRefusal(`Zone ${identifier} has no readable polygon of 3 to ${MAX_ZONE_POINTS} points, so the flight cannot be checked against it.`)
      const upperLimit = parseStrictFiniteNumber(volume?.upperLimit ?? item?.upperLimit ?? item?.upperLimitM)
      return {
        identifier,
        name: String(item?.name ?? item?.properties?.name ?? 'Unnamed U-Space Zone'),
        restriction: RESTRICTIONS.includes(restriction) ? restriction : 'CONDITIONAL',
        upperLimitM: upperLimit ?? 120,
        reason: String(item?.reason ?? item?.properties?.reason ?? 'Airspace restriction'),
        polygon: polygon as LonLat[],
      }
    })
  })
}

export function evaluateUspaceZones(
  flightPoints: readonly LonLat[],
  zones: readonly Ed269ZoneFeature[],
): UspaceAirspaceVerdict {
  if (flightPoints.length === 0 || flightPoints.some(point => readablePoint(point) === null))
    throw new AssessmentRefusal('Every flight point needs a longitude and a latitude, in that order.')
  if (zones.length === 0)
    throw new AssessmentRefusal('No airspace zones were given, so nothing can be called clear.')
  const hits: UspaceAirspaceVerdict['intersectingZones'] = []
  let maxAglMeters = 120

  for (const zone of zones) {
    const intersects = flightPoints.some(pt => pointInRing(pt, zone.polygon))
    if (!intersects)
      continue
    hits.push({
      identifier: zone.identifier,
      name: zone.name,
      restriction: zone.restriction,
      reason: zone.reason || 'ED-269 restriction',
    })
    if (zone.restriction === 'PROHIBITED')
      maxAglMeters = 0
    else if (zone.upperLimitM !== undefined && zone.upperLimitM < maxAglMeters)
      maxAglMeters = zone.upperLimitM
  }

  const hasProhibited = hits.some(h => h.restriction === 'PROHIBITED')
  const hasAuthReq = hits.some(h => h.restriction === 'REQ_AUTHORISATION' || h.restriction === 'CONDITIONAL')

  return {
    flightPermittedWithoutExtraClearance: !hasProhibited && !hasAuthReq,
    status: hasProhibited ? 'PROHIBITED' : hasAuthReq ? 'REQ_AUTHORISATION' : 'CLEAR',
    maxAglMeters,
    intersectingZones: hits,
  }
}
