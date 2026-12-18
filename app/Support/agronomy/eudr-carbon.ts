import { createHash } from 'node:crypto'

/**
 * EU Deforestation-Free Regulation (EUDR 2023/1115) Geolocation Due-Diligence
 * Statement (DDS) & Regenerative Soil Organic Carbon (SOC) Credit Estimator.
 */

export interface EudrParcelInput {
  parcelId: string
  commodity: 'cattle_beef' | 'soy' | 'wood' | 'arable_non_eudr'
  areaHectares: number
  centroidLat: number
  centroidLon: number
  landUsePriorTo2020Dec31: 'cropland' | 'permanent_grassland' | 'forest'
  noTillAdopted?: boolean
  coverCropAdopted?: boolean
  strawRetained?: boolean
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
    if (p.landUsePriorTo2020Dec31 === 'forest' || !haValid || !latValid || !lonValid)
      nonCompliantParcelIds.push(p.parcelId)

    // Conservative EU CRCF regenerative SOC sequestration rates (t CO2e/ha/yr)
    const perHaRate = (p.noTillAdopted ? 0.55 : 0) + (p.coverCropAdopted ? 0.45 : 0) + (p.strawRetained ? 0.25 : 0)
    totalCo2e += ha * perHaRate

    return {
      type: 'Feature',
      properties: {
        parcelId: p.parcelId,
        commodity: p.commodity,
        areaHectares: Number(ha.toFixed(2)),
        landUseCutoff2020: p.landUsePriorTo2020Dec31,
        deforestationFree: p.landUsePriorTo2020Dec31 !== 'forest' && haValid && latValid && lonValid,
        polygonRequiredUnderEudrArt9: ha > 4,
      },
      geometry: {
        type: 'Point',
        coordinates: [
          lonValid ? Number(p.centroidLon.toFixed(6)) : 0,
          latValid ? Number(p.centroidLat.toFixed(6)) : 0,
        ],
      },
    }
  })

  const generatedAt = new Date().toISOString()
  const geoJsonFeatureCollection = { type: 'FeatureCollection', features }
  const ddsReference = `EUDR-${generatedAt.slice(0, 10).replace(/-/g, '')}-${createHash('sha256').update(`${input.farmName}:${totalHectares}:${generatedAt}`).digest('hex').slice(0, 8).toUpperCase()}`

  const body = {
    ddsReference,
    farmName: input.farmName.trim().slice(0, 120),
    cutoffDate: '2020-12-31' as const,
    deforestationFreeVerified: validParcels.length > 0 && nonCompliantParcelIds.length === 0,
    nonCompliantParcelIds,
    totalHectares: Number(totalHectares.toFixed(2)),
    estimatedAnnualSocTonnesCo2e: Number(totalCo2e.toFixed(2)),
    estimatedAnnualCarbonCreditEur: Number((totalCo2e * priceEur).toFixed(2)),
    geoJsonFeatureCollection,
    generatedAt,
  }
  const statementSha256 = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return { ...body, statementSha256 }
}
