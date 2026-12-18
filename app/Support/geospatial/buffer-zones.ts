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

export function evaluateDriftBufferZones(
  parcelVertices: readonly LonLat[],
  sensitiveFeatures: readonly SensitiveFeaturePoint[],
): BufferComplianceVerdict {
  if (parcelVertices.length === 0 || sensitiveFeatures.length === 0) {
    return {
      compliant: true,
      minimumDistanceMeters: 999,
      nearestFeature: null,
      requiredBufferMeters: 0,
      recommendedNozzleDriftReductionPercent: 50,
      violations: [],
    }
  }

  let globalMin = Number.POSITIVE_INFINITY
  let nearestLabel: string | null = null
  let highestRequiredBuffer = 0
  const violations: string[] = []

  for (const feat of sensitiveFeatures) {
    let minForFeat = Number.POSITIVE_INFINITY
    for (const vertex of parcelVertices) {
      const dist = haversineMeters(vertex, feat.coordinates)
      if (dist < minForFeat)
        minForFeat = dist
    }
    const rounded = Math.round(minForFeat * 10) / 10
    if (rounded < globalMin) {
      globalMin = rounded
      nearestLabel = `${feat.label} (${feat.kind})`
    }
    const req = REQUIRED_BUFFER_BY_KIND[feat.kind]
    if (req > highestRequiredBuffer)
      highestRequiredBuffer = req
    if (rounded < req)
      violations.push(`${feat.label} (${feat.kind}) is ${rounded} m away (< ${req} m statutory buffer). Carve out a zero-rate buffer strip.`)
  }

  const nozzleClass: 50 | 75 | 90 = globalMin < 15 ? 90 : globalMin < 30 ? 75 : 50

  return {
    compliant: violations.length === 0,
    minimumDistanceMeters: Number.isFinite(globalMin) ? globalMin : 999,
    nearestFeature: nearestLabel,
    requiredBufferMeters: highestRequiredBuffer,
    recommendedNozzleDriftReductionPercent: nozzleClass,
    violations,
  }
}
