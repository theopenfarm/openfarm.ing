import { createHash } from 'node:crypto'
import { greatCircleMeters } from '../geospatial/great-circle'
import { computeGeodesicHectares, hasSelfIntersection, parcelRepresentativePoint } from '../geospatial/parcel-import'
import { canonicalJson } from '../security/privacy'
import { SOIL_CARBON_T_CO2E_PER_HA } from './soil-carbon-rates'

/**
 * EU Deforestation-Free Regulation (EUDR 2023/1115) Geolocation Due-Diligence
 * Statement (DDS) & Regenerative Soil Organic Carbon (SOC) Credit Estimator.
 *
 * Regulation (EU) 2023/1115, checked 2026-12-22 against https://eur-lex.europa.eu/eli/reg/2023/1115/oj
 * - Art. 2 (13) (a): grown on land not deforested after 31 December 2020.
 * - Art. 2 (13) (b): wood harvested from a forest without inducing forest degradation
 *   after 31 December 2020. Wood from a standing forest is therefore lawful.
 * - Art. 2 (28): plots above 4 ha need a polygon, except for cattle.
 */

export const EUDR_COMMODITIES = ['cattle_beef', 'soy', 'wood', 'cocoa', 'coffee', 'oil_palm', 'rubber', 'arable_non_eudr'] as const
export type EudrCommodity = typeof EUDR_COMMODITIES[number]
export const EUDR_LAND_USES = ['cropland', 'permanent_grassland', 'forest'] as const

export interface EudrParcelInput {
  parcelId: string
  commodity: EudrCommodity
  areaHectares: number
  centroidLat: number
  centroidLon: number
  landUsePriorTo2020Dec31: typeof EUDR_LAND_USES[number]
  /** For wood from a forest: whether the harvest degraded it after 31 December 2020. Unknown is not a no. */
  forestDegradedAfter2020?: boolean
  /** GeoJSON outer ring [[lon, lat], ...] required under EUDR Art. 9(1)(d) for >4 ha non-cattle regulated commodities. */
  polygonCoordinates?: Array<[number, number]>
  noTillAdopted?: boolean
  coverCropAdopted?: boolean
  strawRetained?: boolean
}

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
  if (distinct.size < 3 || hasSelfIntersection(typed))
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

/** The drawn boundary and the declared area may differ by this share, for survey and rounding differences. */
const AREA_TOLERANCE = 0.1

/** Why a boundary does not describe the parcel it was sent for, or null when it does. */
function boundaryMismatch(ring: Array<[number, number]>, parcel: EudrParcelInput): string | null {
  const [lon, lat] = parcelRepresentativePoint(ring)
  const reachM = Math.max(...ring.map(([x, y]) => greatCircleMeters(lat, lon, y, x)))
  const apartM = greatCircleMeters(lat, lon, parcel.centroidLat, parcel.centroidLon)
  if (apartM > reachM)
    return `the boundary lies ${apartM < 1000 ? `${Math.round(apartM)} m` : `${Math.round(apartM / 1000)} km`} away from the parcel's stated position`
  const ringHa = computeGeodesicHectares(ring)
  if (Math.abs(ringHa - parcel.areaHectares) > ringHa * AREA_TOLERANCE)
    return `the boundary encloses ${ringHa.toFixed(2)} ha, not the stated ${parcel.areaHectares} ha`
  return null
}

export interface EudrCarbonDdsResult {
  ddsReference: string
  farmName: string
  cutoffDate: '2020-12-31'
  deforestationFreeVerified: boolean
  /** Parcels that fail a condition or whose evidence does not settle it. */
  nonCompliantParcelIds: string[]
  parcelIssues: Array<{ parcelId: string, reasons: string[] }>
  conditionsNotChecked: string
  totalHectares: number
  estimatedAnnualSocTonnesCo2e: number
  /** Null without a carbon price. */
  estimatedAnnualCarbonCreditEur: number | null
  geoJsonFeatureCollection: Record<string, unknown>
  statementSha256: string
  generatedAt: string
}

export function buildEudrAndCarbonDds(input: {
  farmName: string
  carbonPriceEurPerTonne?: number
  parcels: EudrParcelInput[]
}): EudrCarbonDdsResult {
  const price = input.carbonPriceEurPerTonne
  const priceEur = typeof price === 'number' && Number.isFinite(price) && price >= 0 ? price : null
  const parcelIssues: EudrCarbonDdsResult['parcelIssues'] = []
  let totalHectares = 0
  let totalCo2e = 0
  const validParcels = Array.isArray(input.parcels) ? input.parcels : []

  const features = validParcels.map((p) => {
    const haValid = typeof p.areaHectares === 'number' && Number.isFinite(p.areaHectares) && p.areaHectares > 0
    const latValid = typeof p.centroidLat === 'number' && Number.isFinite(p.centroidLat) && p.centroidLat >= -90 && p.centroidLat <= 90
    const lonValid = typeof p.centroidLon === 'number' && Number.isFinite(p.centroidLon) && p.centroidLon >= -180 && p.centroidLon <= 180
    const ha = haValid ? p.areaHectares : 0
    totalHectares += ha
    // EUDR Art. 2 (28): >4 ha plots for regulated commodities other than cattle require full polygon geolocation
    const polygonRequired = ha > 4 && POLYGON_REQUIRED_COMMODITIES.has(p.commodity)
    const hasValidPolygon = isValidPolygonRing(p.polygonCoordinates)
    const mismatch = hasValidPolygon && haValid && latValid && lonValid ? boundaryMismatch(p.polygonCoordinates!, p) : null

    const reasons: string[] = []
    if (!EUDR_COMMODITIES.includes(p.commodity))
      reasons.push('the commodity is not known')
    if (!EUDR_LAND_USES.includes(p.landUsePriorTo2020Dec31))
      reasons.push('the land use before 31 December 2020 is not known')
    else if (p.landUsePriorTo2020Dec31 === 'forest' && p.commodity !== 'wood')
      reasons.push('the land was forest before 31 December 2020')
    else if (p.landUsePriorTo2020Dec31 === 'forest' && p.forestDegradedAfter2020 !== false) {
      reasons.push(p.forestDegradedAfter2020 === true
        ? 'the harvest degraded the forest after 31 December 2020'
        : 'it is not confirmed that the harvest did not degrade the forest after 31 December 2020')
    }
    if (!haValid)
      reasons.push('the area is not known')
    if (!latValid || !lonValid)
      reasons.push('the position is not known')
    if (p.polygonCoordinates !== undefined && !hasValidPolygon)
      reasons.push('the boundary is not a closed ring without crossings')
    else if (polygonRequired && !hasValidPolygon)
      reasons.push('a plot above 4 ha needs its boundary')
    if (mismatch !== null)
      reasons.push(mismatch)
    const parcelCompliant = reasons.length === 0
    if (!parcelCompliant)
      parcelIssues.push({ parcelId: String(p.parcelId ?? 'unknown'), reasons })

    // Only compliant parcels accrue carbon credits.
    const perHaRate = (p.noTillAdopted ? SOIL_CARBON_T_CO2E_PER_HA.reducedTillage : 0)
      + (p.coverCropAdopted ? SOIL_CARBON_T_CO2E_PER_HA.coverCrop : 0)
      + (p.strawRetained ? SOIL_CARBON_T_CO2E_PER_HA.strawRetained : 0)
    if (parcelCompliant)
      totalCo2e += ha * perHaRate

    const geometry = hasValidPolygon
      ? { type: 'Polygon', coordinates: [p.polygonCoordinates] }
      : latValid && lonValid
        ? { type: 'Point', coordinates: [Number(p.centroidLon.toFixed(6)), Number(p.centroidLat.toFixed(6))] }
        : null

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
    deforestationFreeVerified: validParcels.length > 0 && parcelIssues.length === 0,
    nonCompliantParcelIds: parcelIssues.map(issue => issue.parcelId),
    parcelIssues,
    conditionsNotChecked: 'Rests on the land use and harvest you stated. The country of production, its laws (Art. 3 (b)) and satellite evidence are not checked.',
    totalHectares: Number(totalHectares.toFixed(2)),
    estimatedAnnualSocTonnesCo2e: Number(totalCo2e.toFixed(2)),
    estimatedAnnualCarbonCreditEur: priceEur === null ? null : Number((totalCo2e * priceEur).toFixed(2)),
    geoJsonFeatureCollection,
    generatedAt,
  }
  const statementSha256 = createHash('sha256').update(canonicalJson(body)).digest('hex')
  return { ...body, statementSha256 }
}
