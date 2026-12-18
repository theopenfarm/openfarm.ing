import type { LonLat } from '../geospatial/buffer-zones'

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

export function parseEd269Zones(rawJson: unknown): Ed269ZoneFeature[] {
  let obj: any
  try {
    obj = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson
  }
  catch {
    return []
  }
  const list = (Array.isArray(obj?.features) ? obj.features : Array.isArray(obj) ? obj : []).slice(0, 200)
  const zones: Ed269ZoneFeature[] = []

  for (const item of list) {
    const ring = item?.geometry?.horizontalProjection?.coordinates?.[0]
      ?? item?.geometry?.coordinates?.[0]
      ?? item?.polygon
    if (!Array.isArray(ring) || ring.length < 3)
      continue
    const restriction = String(item?.restriction ?? item?.properties?.restriction ?? 'CONDITIONAL').toUpperCase() as Ed269ZoneFeature['restriction']
    const validPolygon = ring
      .slice(0, 500)
      .filter((p: unknown): p is LonLat => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
    if (validPolygon.length < 3)
      continue
    zones.push({
      identifier: String(item?.identifier ?? item?.properties?.identifier ?? `ZONE-${zones.length + 1}`),
      name: String(item?.name ?? item?.properties?.name ?? 'Unnamed U-Space Zone'),
      restriction: ['PROHIBITED', 'REQ_AUTHORISATION', 'CONDITIONAL', 'NO_RESTRICTION'].includes(restriction) ? restriction : 'CONDITIONAL',
      upperLimitM: Number.isFinite(Number(item?.upperLimit ?? item?.upperLimitM)) ? Number(item?.upperLimit ?? item?.upperLimitM) : 120,
      reason: String(item?.reason ?? item?.properties?.reason ?? 'Airspace restriction'),
      polygon: validPolygon,
    })
  }
  return zones
}

export function evaluateUspaceZones(
  flightPoints: readonly LonLat[],
  zones: readonly Ed269ZoneFeature[],
): UspaceAirspaceVerdict {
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
