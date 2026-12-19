import { createHash } from 'node:crypto'
import { canonicalJson } from '../security/privacy'

/**
 * EU Deforestation-Free Regulation (EUDR 2023/1115) Geolocation Due-Diligence
 * Statement (DDS) & Regenerative Soil Organic Carbon (SOC) Credit Estimator.
 */

export type EudrCommodity =
  | 'cattle_beef'
  | 'soy'
  | 'wood'
  | 'cocoa'
  | 'coffee'
  | 'oil_palm'
  | 'rubber'
  | 'arable_non_eudr'

export interface EudrParcelInput {
  parcelId: string
  commodity: EudrCommodity
  areaHectares: number
  centroidLat: number
  centroidLon: number
  landUsePriorTo2020Dec31: 'cropland' | 'permanent_grassland' | 'forest'
  /** GeoJSON outer ring [[lon, lat], ...] required under EUDR Art. 9(1)(d) for >4 ha non-cattle regulated commodities. */
  polygonCoordinates?: Array<[number, number]>
  noTillAdopted?: boolean
  coverCropAdopted?: boolean
  strawRetained?: boolean
}

const COMPLIANT_PRE_2020_LAND_USE = new Set(['cropland', 'permanent_grassland'])
const VALID_EUDR_COMMODITIES = new Set<EudrCommodity>([
  'cattle_beef',
  'soy',
  'wood',
  'cocoa',
  'coffee',
  'oil_palm',
  'rubber',
  'arable_non_eudr',
])
const POLYGON_REQUIRED_COMMODITIES = new Set<EudrCommodity>([
  'soy',
  'wood',
  'cocoa',
  'coffee',
  'oil_palm',
  'rubber',
])

function isValidPolygonRing(ring: unknown): ring is Array<[number, number]> {
  if (!Array.isArray(ring) || ring.length < 4)
    return false
  const validPts = ring.every(pt =>
    Array.isArray(pt)
    && pt.length >= 2
    && typeof pt[0] === 'number' && Number.isFinite(pt[0]) && pt[0] >= -180 && pt[0] <= 180
    && typeof pt[1] === 'number' && Number.isFinite(pt[1]) && pt[1] >= -90 && pt[1] <= 90,
  )
  if (!validPts)
    return false
  const typed = ring as Array<[number, number]>
  // Enforce closed ring (first === last)
  const first = typed[0]!
  const last = typed[typed.length - 1]!
  if (first[0] !== last[0] || first[1] !== last[1])
    return false
  // Require at least 3 distinct vertices
  const distinct = new Set(typed.slice(0, -1).map(pt => `${pt[0]},${pt[1]}`))
  if (distinct.size < 3)
    return false
  // Require non-zero shoelace signed area
  let area2 = 0
  for (let i = 0; i < typed.length - 1; i++) {
    const [x1, y1] = typed[i]!
    const [x2, y2] = typed[i + 1]!
    area2 += x1 * y2 - x2 * y1
  }
  return Math.abs(area2) > 1e-12
}

export interface EudrCarbonDdsResult {
  ddsReference: string
  farmName: string
  cutoffDate: '2020-12-31'
  deforestationFreeVerified: boolean
  nonCompliantParcelIds: string[]
  totalHectares: number
  estimatedAnnualSocTonnesCo2e: number
  estimatedAnnualCarbonCreditEur: number
  geoJsonFeatureCollection: Record<string, unknown>
  statementSha256: string
  generatedAt: string
}

export function buildEudrAndCarbonDds(input: {
  farmName: string
  carbonPriceEurPerTonne?: number
  parcels: EudrParcelInput[]
}): EudrCarbonDdsResult {
  const rawPrice = Number(input.carbonPriceEurPerTonne ?? 68)
  const priceEur = Number.isFinite(rawPrice) ? Math.max(10, rawPrice) : 68
  const nonCompliantParcelIds: string[] = []
  let totalHectares = 0
  let totalCo2e = 0
  const validParcels = Array.isArray(input.parcels) ? input.parcels : []

  const features = validParcels.map((p) => {
    const haValid = typeof p.areaHectares === 'number' && Number.isFinite(p.areaHectares) && p.areaHectares > 0
    const latValid = typeof p.centroidLat === 'number' && Number.isFinite(p.centroidLat) && p.centroidLat >= -90 && p.centroidLat <= 90
    const lonValid = typeof p.centroidLon === 'number' && Number.isFinite(p.centroidLon) && p.centroidLon >= -180 && p.centroidLon <= 180
    const ha = haValid ? p.areaHectares : 0
    totalHectares += ha
    const commodityValid = VALID_EUDR_COMMODITIES.has(p.commodity)
    const landUseCompliant = COMPLIANT_PRE_2020_LAND_USE.has(p.landUsePriorTo2020Dec31)
    // EUDR Art. 9(1)(d): >4 ha plots for regulated commodities other than cattle require full polygon geolocation
    const polygonRequired = ha > 4 && POLYGON_REQUIRED_COMMODITIES.has(p.commodity)
    const hasValidPolygon = isValidPolygonRing(p.polygonCoordinates)
    const parcelCompliant = commodityValid && landUseCompliant && haValid && latValid && lonValid && (!polygonRequired || hasValidPolygon)
    if (!parcelCompliant)
      nonCompliantParcelIds.push(String(p.parcelId ?? 'unknown'))

    // Conservative EU CRCF regenerative SOC sequestration rates (t CO2e/ha/yr) — only compliant parcels accrue carbon credits
    const perHaRate = (p.noTillAdopted ? 0.55 : 0) + (p.coverCropAdopted ? 0.45 : 0) + (p.strawRetained ? 0.25 : 0)
    if (parcelCompliant)
      totalCo2e += ha * perHaRate

    const geometry = hasValidPolygon
      ? { type: 'Polygon', coordinates: [p.polygonCoordinates] }
      : {
          type: 'Point',
          coordinates: [
            lonValid ? Number(p.centroidLon.toFixed(6)) : 0,
            latValid ? Number(p.centroidLat.toFixed(6)) : 0,
          ],
        }

    return {
      type: 'Feature',
      properties: {
        parcelId: p.parcelId,
        commodity: p.commodity,
        areaHectares: Number(ha.toFixed(2)),
        landUseCutoff2020: p.landUsePriorTo2020Dec31,
        deforestationFree: parcelCompliant,
        polygonRequiredUnderEudrArt9: polygonRequired,
        polygonProvided: hasValidPolygon,
      },
      geometry,
    }
  })

  const safeFarmName = String(input.farmName ?? '').trim().slice(0, 120)
  const generatedAt = new Date().toISOString()
  const geoJsonFeatureCollection = { type: 'FeatureCollection', features }
  const ddsReference = `EUDR-${generatedAt.slice(0, 10).replace(/-/g, '')}-${createHash('sha256').update(`${safeFarmName}:${totalHectares}:${generatedAt}`).digest('hex').slice(0, 8).toUpperCase()}`

  const body = {
    ddsReference,
    farmName: safeFarmName,
    cutoffDate: '2020-12-31' as const,
    deforestationFreeVerified: validParcels.length > 0 && nonCompliantParcelIds.length === 0,
    nonCompliantParcelIds,
    totalHectares: Number(totalHectares.toFixed(2)),
    estimatedAnnualSocTonnesCo2e: Number(totalCo2e.toFixed(2)),
    estimatedAnnualCarbonCreditEur: Number((totalCo2e * priceEur).toFixed(2)),
    geoJsonFeatureCollection,
    generatedAt,
  }
  const statementSha256 = createHash('sha256').update(canonicalJson(body)).digest('hex')
  return { ...body, statementSha256 }
}
