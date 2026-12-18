import type { LonLat } from '../geospatial/parcel-import'
import type { IsoxmlPrescriptionRequest } from './isoxml'
import { computeGeodesicHectares, hasSelfIntersection, ringRelation } from '../geospatial/parcel-import'

function validRing(raw: unknown): LonLat[] | null {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 501
    || !raw.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90))
    return null
  const points = raw.map(([x, y]) => [Number(x.toFixed(7)), Number(y.toFixed(7))] as LonLat)
  if (String(points[0]) === String(points.at(-1)))
    points.pop()
  if (points.length < 3 || new Set(points.map(String)).size !== points.length || hasSelfIntersection(points) || !computeGeodesicHectares(points))
    return null
  return points
}

/** Validate the coordinates at the precision actually emitted to the controller. */
export function prescriptionGeometry(input: IsoxmlPrescriptionRequest): string | null {
  const outer = validRing(input.fieldBoundary)
  const holes = input.excludedRings ?? []
  if (!outer || !Array.isArray(holes) || !Number.isFinite(input.fieldHectares) || !(input.fieldHectares! > 0))
    return 'A georeferenced field boundary and measured field area are required.'
  const polygons: LonLat[][] = []
  let available = computeGeodesicHectares(outer)
  for (const raw of holes) {
    const hole = validRing(raw)
    if (!hole || ringRelation(hole, outer, true) !== 'inside' || polygons.some(p => ringRelation(hole, p, true) !== 'outside'))
      return 'Invalid field exclusion.'
    polygons.push(hole)
    available -= computeGeodesicHectares(hole)
  }
  if (Math.abs(available - input.fieldHectares!) > 0.01)
    return 'Field area does not match the approved geometry.'
  let sum = 0
  for (const zone of input.zones) {
    const ring = validRing(zone.polygon)
    if (!ring || ringRelation(ring, outer) !== 'inside')
      return `Zone ${zone.zoneId} needs a valid polygon inside the field.`
    if (polygons.some(p => ringRelation(ring, p) !== 'outside'))
      return `Zone ${zone.zoneId} overlaps a zone or exclusion.`
    const hectares = computeGeodesicHectares(ring)
    if (!Number.isFinite(zone.areaHa) || !(zone.areaHa! > 0) || Math.abs(hectares - zone.areaHa!) > 0.005)
      return `Zone ${zone.zoneId} area does not match its geometry.`
    sum += zone.areaHa!
    polygons.push(ring)
  }
  return Math.abs(sum - available) > 0.01 ? 'Include every field zone, including zero-rate buffers.' : null
}
