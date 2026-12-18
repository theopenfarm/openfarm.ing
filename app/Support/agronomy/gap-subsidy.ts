/**
 * EU CAP / German GAP `Öko-Regelungen` (`ÖR 1-7`) Eco-Scheme Subsidy Estimator.
 *
 * Computes indicative annual EUR/year eco-scheme payments from a holding's
 * parcel mix, non-productive strips, diverse crop rotation, extensive
 * grassland, and chemical-free arable management.
 */

export interface GapSubsidyInput {
  farmName: string
  arableHectares: number
  nonProductiveStripHectares?: number
  diverseCropRotationEligible?: boolean
  extensiveGrasslandHectares?: number
  chemicalFreeArableHectares?: number
  agroforestryHectares?: number
}

export interface GapMeasureBreakdown {
  code: string
  label: string
  eligibleHectares: number
  rateEurPerHa: number
  estimatedAnnualEur: number
}

export interface GapSubsidyEstimate {
  farmName: string
  scheme: 'EU CAP / DE GAP Öko-Regelungen (indicative)'
  totalEstimatedAnnualEur: number
  measures: GapMeasureBreakdown[]
}

export function estimateGapEcoSchemeSubsidies(input: GapSubsidyInput): GapSubsidyEstimate {
  const measures: GapMeasureBreakdown[] = []

  const or1aHa = Math.max(0, Math.min(input.arableHectares * 0.08, input.nonProductiveStripHectares ?? 0))
  if (or1aHa > 0) {
    measures.push({
      code: 'ÖR 1a',
      label: 'Non-productive arable strips & biodiversity edges',
      eligibleHectares: Math.round(or1aHa * 10) / 10,
      rateEurPerHa: 1300,
      estimatedAnnualEur: Math.round(or1aHa * 1300),
    })
  }

  if (input.diverseCropRotationEligible && input.arableHectares > 0) {
    measures.push({
      code: 'ÖR 2',
      label: 'Diverse crop rotation (>= 5 main crops + legumes)',
      eligibleHectares: Math.round(input.arableHectares * 10) / 10,
      rateEurPerHa: 60,
      estimatedAnnualEur: Math.round(input.arableHectares * 60),
    })
  }

  const or4Ha = Math.max(0, input.extensiveGrasslandHectares ?? 0)
  if (or4Ha > 0) {
    measures.push({
      code: 'ÖR 4',
      label: 'Extensive permanent grassland management',
      eligibleHectares: Math.round(or4Ha * 10) / 10,
      rateEurPerHa: 115,
      estimatedAnnualEur: Math.round(or4Ha * 115),
    })
  }

  const or6Ha = Math.max(0, Math.min(input.arableHectares, input.chemicalFreeArableHectares ?? 0))
  if (or6Ha > 0) {
    measures.push({
      code: 'ÖR 6',
      label: 'Chemical-synthetic pesticide-free arable parcels (mechanical / spot)',
      eligibleHectares: Math.round(or6Ha * 10) / 10,
      rateEurPerHa: 150,
      estimatedAnnualEur: Math.round(or6Ha * 150),
    })
  }

  const or3Ha = Math.max(0, input.agroforestryHectares ?? 0)
  if (or3Ha > 0) {
    measures.push({
      code: 'ÖR 3',
      label: 'Agroforestry woody strips',
      eligibleHectares: Math.round(or3Ha * 10) / 10,
      rateEurPerHa: 200,
      estimatedAnnualEur: Math.round(or3Ha * 200),
    })
  }

  const totalEstimatedAnnualEur = measures.reduce((sum, m) => sum + m.estimatedAnnualEur, 0)
  return {
    farmName: input.farmName,
    scheme: 'EU CAP / DE GAP Öko-Regelungen (indicative)',
    totalEstimatedAnnualEur,
    measures,
  }
}
