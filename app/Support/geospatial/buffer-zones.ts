/**
 * Statutory Waterway, Organic Neighbor & Residential Spray Drift Buffer Verifier.
 *
 * Computes the shortest distance from a field parcel's edge to each sensitive
 * feature, measured over the feature's whole shape (a stream or ditch as a
 * line, a pond, reserve or neighbouring parcel as an area), and compares it
 * with the buffer strip each kind asks for. Without any mapped feature there is
 * nothing to compare: that is not assessed, never compliant.
 */

import { greatCircleMeters } from './great-circle'

export type LonLat = [number, number]

/** A feature's shape: a stream or ditch is a line, a pond or reserve an area. */
export type SensitiveFeatureGeometry =
  | { type: 'Point', coordinates: LonLat }
  | { type: 'LineString', coordinates: LonLat[] }
  | { type: 'Polygon', coordinates: LonLat[][] }

export const SENSITIVE_FEATURE_KINDS = ['waterway', 'organic_neighbor', 'residential', 'nature_reserve'] as const

export interface SensitiveFeaturePoint {
  id?: string
  label?: string
  kind: typeof SENSITIVE_FEATURE_KINDS[number]
  /** A single point, for a feature known only by one position. */
  coordinates?: LonLat
  /** The feature's shape, measured whole; preferred over `coordinates`. */
  geometry?: SensitiveFeatureGeometry
}

export interface BufferComplianceVerdict {
  /** null when the buffers could not be checked: see `notAssessed`. */
  compliant: boolean | null
  /** null when no feature could be measured. */
  minimumDistanceMeters: number | null
  nearestFeature: string | null
  requiredBufferMeters: number | null
  recommendedNozzleDriftReductionPercent: 50 | 75 | 90 | null
  violations: string[]
  /** Why the check is incomplete. */
  notAssessed: string[]
}

const REQUIRED_BUFFER_BY_KIND: Record<SensitiveFeaturePoint['kind'], number> = {
  waterway: 10,
  organic_neighbor: 10,
  residential: 20,
  nature_reserve: 20,
}

export function haversineMeters(a: LonLat, b: LonLat): number {
  return greatCircleMeters(a[1], a[0], b[1], b[0])
}

function isValidLonLat(pt: LonLat): boolean {
  return Array.isArray(pt)
    && pt.length >= 2
    && Number.isFinite(pt[0])
    && Number.isFinite(pt[1])
    && pt[0] >= -180 && pt[0] <= 180
    && pt[1] >= -90 && pt[1] <= 90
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

/**
 * Shortest distance in meters from point `p` to line segment `a`-`b` using a
 * local equirectangular tangent projection centered on `p` (sub-meter accuracy
 * for agricultural parcel edges) refined with exact Haversine distance to the
 * projected closest point.
 */
function pointToSegmentMeters(p: LonLat, a: LonLat, b: LonLat): number {
  const cosLat = Math.cos((p[1] * Math.PI) / 180)
  const ax = (a[0] - p[0]) * cosLat
  const ay = a[1] - p[1]
  const bx = (b[0] - p[0]) * cosLat
  const by = b[1] - p[1]
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-18)
    return haversineMeters(p, a)
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq))
  const proj: LonLat = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
  return haversineMeters(p, proj)
}

function orientation(a: LonLat, b: LonLat, c: LonLat): number {
  return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
}

function onSegment(a: LonLat, b: LonLat, p: LonLat): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1])
}

function segmentsCross(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)
  if (o1 !== o2 && o3 !== o4)
    return true
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b))
}

/** The segments of a path; a closed ring also joins its last point to its first. */
function segmentsOf(points: readonly LonLat[], closed: boolean): Array<[LonLat, LonLat]> {
  if (points.length === 1)
    return [[points[0]!, points[0]!]]
  const segments: Array<[LonLat, LonLat]> = []
  for (let i = 0; i + 1 < points.length; i++)
    segments.push([points[i]!, points[i + 1]!])
  if (closed && points.length >= 3)
    segments.push([points[points.length - 1]!, points[0]!])
  return segments
}

/** The shape to measure: its points, and whether they enclose an area. */
function geometryShape(g: SensitiveFeatureGeometry): { points: LonLat[], area: boolean } | null {
  if (g.type === 'Point' && isValidLonLat(g.coordinates))
    return { points: [g.coordinates], area: false }
  if (g.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2 && g.coordinates.every(isValidLonLat))
    return { points: g.coordinates, area: false }
  if (g.type === 'Polygon' && Array.isArray(g.coordinates?.[0]) && g.coordinates[0].length >= 3 && g.coordinates[0].every(isValidLonLat))
    return { points: g.coordinates[0], area: true }
  return null
}

/** Whether a value from outside is a GeoJSON shape this check can measure. */
export function isSensitiveFeatureGeometry(raw: unknown): raw is SensitiveFeatureGeometry {
  return typeof raw === 'object' && raw !== null && geometryShape(raw as SensitiveFeatureGeometry) !== null
}

function featureShape(feat: SensitiveFeaturePoint): { points: LonLat[], area: boolean } | null {
  if (feat.geometry)
    return geometryShape(feat.geometry)
  return feat.coordinates && isValidLonLat(feat.coordinates) ? { points: [feat.coordinates], area: false } : null
}

/** Shortest distance between the parcel and a feature: zero where they touch, cross or overlap. */
function parcelToFeatureMeters(parcel: readonly LonLat[], shape: { points: LonLat[], area: boolean }): number {
  const parcelArea = parcel.length >= 3
  if (parcelArea && shape.points.some(p => pointInRing(p, parcel)))
    return 0
  if (shape.area && parcel.some(p => pointInRing(p, shape.points)))
    return 0
  const parcelSegments = segmentsOf(parcel, parcelArea)
  const featureSegments = segmentsOf(shape.points, shape.area)
  let min = Number.POSITIVE_INFINITY
  for (const [a, b] of parcelSegments) {
    for (const [c, d] of featureSegments) {
      if (segmentsCross(a, b, c, d))
        return 0
      min = Math.min(min, pointToSegmentMeters(c, a, b), pointToSegmentMeters(d, a, b), pointToSegmentMeters(a, c, d), pointToSegmentMeters(b, c, d))
    }
  }
  return min
}

export function evaluateDriftBufferZones(
  parcelVertices: readonly LonLat[],
  sensitiveFeatures: readonly SensitiveFeaturePoint[],
): BufferComplianceVerdict {
  const unmeasured = {
    minimumDistanceMeters: null,
    nearestFeature: null,
    requiredBufferMeters: null,
    recommendedNozzleDriftReductionPercent: null,
  }
  if (parcelVertices.length === 0 || parcelVertices.some(v => !isValidLonLat(v))) {
    return {
      ...unmeasured,
      compliant: false,
      violations: [parcelVertices.length === 0
        ? 'The parcel has no boundary: spray drift buffers cannot be verified.'
        : 'The parcel has a vertex that is not a WGS84 position: spray drift buffers cannot be verified.'],
      notAssessed: [],
    }
  }
  if (sensitiveFeatures.length === 0) {
    return {
      ...unmeasured,
      compliant: null,
      violations: [],
      notAssessed: ['No waterway, organic neighbour, home or nature reserve was given, so no distance was checked. Map what lies around the field first.'],
    }
  }

  let globalMin = Number.POSITIVE_INFINITY
  let nearestLabel: string | null = null
  let highestRequiredBuffer = 0
  const violations: string[] = []
  const notAssessed: string[] = []
  if (parcelVertices.length < 3)
    notAssessed.push('The parcel is given by fewer than three corners, so only that point or line was measured, not the field.')

  for (const feat of sensitiveFeatures) {
    const knownKind = Object.hasOwn(REQUIRED_BUFFER_BY_KIND, feat.kind)
    const req = knownKind ? REQUIRED_BUFFER_BY_KIND[feat.kind] : 20
    const name = feat.label || feat.id || 'Unnamed feature'
    if (req > highestRequiredBuffer)
      highestRequiredBuffer = req

    const shape = featureShape(feat)
    if (!shape) {
      violations.push(`${name} (${String(feat.kind)}) has no readable position or shape: its buffer cannot be verified.`)
      continue
    }

    const minForFeat = parcelToFeatureMeters(parcelVertices, shape)
    if (minForFeat < globalMin) {
      globalMin = minForFeat
      nearestLabel = `${name} (${feat.kind})`
    }
    if (!knownKind)
      violations.push(`${name} has unrecognized sensitive feature kind "${String(feat.kind)}"; applying conservative ${req} m buffer.`)
    if (minForFeat < req)
      violations.push(`${name} (${feat.kind}) is ${Math.round(minForFeat * 100) / 100} m away (< ${req} m required buffer). Carve out a zero-rate buffer strip.`)
    else if (feat.kind === 'waterway' && shape.points.length === 1)
      notAssessed.push(`${name} is given as a single point, which is rarely the nearest stretch of a waterway. Give its line or outline.`)
  }

  const measured = Number.isFinite(globalMin)
  return {
    compliant: violations.length > 0 ? false : notAssessed.length > 0 ? null : true,
    minimumDistanceMeters: measured ? Math.round(globalMin * 10) / 10 : null,
    nearestFeature: nearestLabel,
    requiredBufferMeters: highestRequiredBuffer,
    recommendedNozzleDriftReductionPercent: !measured || globalMin < 15 ? 90 : globalMin < 30 ? 75 : 50,
    violations,
    notAssessed,
  }
}
