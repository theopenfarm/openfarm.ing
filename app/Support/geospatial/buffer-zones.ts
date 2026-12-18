/**
 * Statutory Waterway, Organic Neighbor & Residential Spray Drift Buffer Verifier.
 *
 * Computes exact minimum Haversine distance from field parcel vertices to
 * sensitive features (streams, ditches, organic boundaries, homes) and enforces
 * `PflSchG` / `NW605-609` buffer strips and anti-drift nozzle classes.
 */

export type LonLat = [number, number]

export interface SensitiveFeaturePoint {
  id: string
  label: string
  kind: 'waterway' | 'organic_neighbor' | 'residential' | 'nature_reserve'
  coordinates: LonLat
}

export interface BufferComplianceVerdict {
  compliant: boolean
  minimumDistanceMeters: number
  nearestFeature: string | null
  requiredBufferMeters: number
  recommendedNozzleDriftReductionPercent: 50 | 75 | 90
  violations: string[]
}

const EARTH_RADIUS_M = 6_371_008.8
const REQUIRED_BUFFER_BY_KIND: Record<SensitiveFeaturePoint['kind'], number> = {
  waterway: 10,
  organic_neighbor: 10,
  residential: 20,
  nature_reserve: 20,
}

export function haversineMeters(a: LonLat, b: LonLat): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(b[1] - a[1])
  const dLon = toRad(b[0] - a[0])
  const lat1 = toRad(a[1])
  const lat2 = toRad(b[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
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

export function evaluateDriftBufferZones(
  parcelVertices: readonly LonLat[],
  sensitiveFeatures: readonly SensitiveFeaturePoint[],
): BufferComplianceVerdict {
  if (sensitiveFeatures.length === 0) {
    return {
      compliant: true,
      minimumDistanceMeters: 999,
      nearestFeature: null,
      requiredBufferMeters: 0,
      recommendedNozzleDriftReductionPercent: 50,
      violations: [],
    }
  }

  if (parcelVertices.length === 0) {
    return {
      compliant: false,
      minimumDistanceMeters: 0,
      nearestFeature: null,
      requiredBufferMeters: 20,
      recommendedNozzleDriftReductionPercent: 90,
      violations: ['Parcel boundary geometry is empty while sensitive features exist: spray drift buffer cannot be verified.'],
    }
  }

  if (parcelVertices.some(v => !isValidLonLat(v))) {
    return {
      compliant: false,
      minimumDistanceMeters: 0,
      nearestFeature: null,
      requiredBufferMeters: 20,
      recommendedNozzleDriftReductionPercent: 90,
      violations: ['Invalid WGS84 parcel vertex coordinates: spray drift buffer cannot be verified.'],
    }
  }

  let globalMin = Number.POSITIVE_INFINITY
  let nearestLabel: string | null = null
  let highestRequiredBuffer = 0
  const violations: string[] = []

  for (const feat of sensitiveFeatures) {
    const knownKind = Object.prototype.hasOwnProperty.call(REQUIRED_BUFFER_BY_KIND, feat.kind)
    const req = knownKind ? REQUIRED_BUFFER_BY_KIND[feat.kind] : 20
    if (req > highestRequiredBuffer)
      highestRequiredBuffer = req

    if (!isValidLonLat(feat.coordinates)) {
      violations.push(`${feat.label} (${String(feat.kind)}) has invalid WGS84 coordinates: buffer verification failed closed.`)
      globalMin = 0
      nearestLabel = `${feat.label} (${String(feat.kind)})`
      continue
    }

    let minForFeat = Number.POSITIVE_INFINITY
    if (parcelVertices.length >= 3 && pointInRing(feat.coordinates, parcelVertices)) {
      minForFeat = 0
    }
    else if (parcelVertices.length === 1) {
      minForFeat = haversineMeters(parcelVertices[0]!, feat.coordinates)
    }
    else {
      for (let i = 0; i < parcelVertices.length; i++) {
        const a = parcelVertices[i]!
        const b = parcelVertices[(i + 1) % parcelVertices.length]!
        const dist = pointToSegmentMeters(feat.coordinates, a, b)
        if (dist < minForFeat)
          minForFeat = dist
      }
    }

    const rounded = Math.round(minForFeat * 10) / 10
    if (minForFeat < globalMin) {
      globalMin = minForFeat
      nearestLabel = `${feat.label} (${feat.kind})`
    }
    if (!knownKind)
      violations.push(`${feat.label} has unrecognized sensitive feature kind "${String(feat.kind)}"; applying conservative ${req} m buffer.`)
    if (minForFeat < req)
      violations.push(`${feat.label} (${feat.kind}) is ${rounded} m away (< ${req} m statutory buffer). Carve out a zero-rate buffer strip.`)
  }

  const nozzleClass: 50 | 75 | 90 = globalMin < 15 ? 90 : globalMin < 30 ? 75 : 50

  return {
    compliant: violations.length === 0,
    minimumDistanceMeters: Number.isFinite(globalMin) ? Math.round(globalMin * 10) / 10 : 999,
    nearestFeature: nearestLabel,
    requiredBufferMeters: highestRequiredBuffer,
    recommendedNozzleDriftReductionPercent: nozzleClass,
    violations,
  }
}
