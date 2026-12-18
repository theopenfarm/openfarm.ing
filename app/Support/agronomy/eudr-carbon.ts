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
  const priceEur = Math.max(10, Number(input.carbonPriceEurPerTonne ?? 68))
  const nonCompliantParcelIds: string[] = []
  let totalHectares = 0
  let totalCo2e = 0

  const features = input.parcels.map((p) => {
    const ha = Math.max(0.01, Number(p.areaHectares))
    totalHectares += ha
    if (p.landUsePriorTo2020Dec31 === 'forest')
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
        deforestationFree: p.landUsePriorTo2020Dec31 !== 'forest',
      },
      geometry: {
        type: 'Point',
        coordinates: [Number(p.centroidLon.toFixed(6)), Number(p.centroidLat.toFixed(6))],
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
    deforestationFreeVerified: nonCompliantParcelIds.length === 0,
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
