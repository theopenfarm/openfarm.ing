/**
 * EU CAP / German GAP `Öko-Regelungen` (`ÖR 1-7`) Eco-Scheme Subsidy Estimator.
 *
 * Uses the exact German GAP tiered ÖR 1a schedule (1,300 EUR/ha for first 1%,
 * 500 EUR/ha for 1-2%, 300 EUR/ha for 2-6% up to 8%) and prevents ÖR 1a / ÖR 6
 * hectare double-counting.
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

function nonNegFinite(val: number | undefined): number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0
}

export function estimateGapEcoSchemeSubsidies(input: GapSubsidyInput): GapSubsidyEstimate {
  const measures: GapMeasureBreakdown[] = []
  const arableHa = nonNegFinite(input.arableHectares)

  // German GAP ÖR 1a tiered schedule:
  // Tier 1 (0..1% of arable): 1,300 EUR/ha
  // Tier 2 (1..2% of arable): 500 EUR/ha
  // Tier 3 (2..6%, max 8% of arable): 300 EUR/ha
  const or1aHa = Math.min(arableHa * 0.08, nonNegFinite(input.nonProductiveStripHectares))
  if (or1aHa > 0) {
    const tier1 = Math.min(or1aHa, arableHa * 0.01)
    const tier2 = Math.min(Math.max(0, or1aHa - tier1), arableHa * 0.01)
    const tier3 = Math.max(0, or1aHa - tier1 - tier2)
    const or1aEur = Math.round(tier1 * 1300 + tier2 * 500 + tier3 * 300)
    const blendedRate = Math.round(or1aEur / or1aHa)
    measures.push({
      code: 'ÖR 1a',
      label: 'Non-productive arable strips & biodiversity edges (tiered 1300/500/300)',
      eligibleHectares: Math.round(or1aHa * 10) / 10,
      rateEurPerHa: blendedRate,
      estimatedAnnualEur: or1aEur,
    })
  }

  if (input.diverseCropRotationEligible && arableHa > 0) {
    measures.push({
      code: 'ÖR 2',
      label: 'Diverse crop rotation (>= 5 main crops + legumes)',
      eligibleHectares: Math.round(arableHa * 10) / 10,
      rateEurPerHa: 60,
      estimatedAnnualEur: Math.round(arableHa * 60),
    })
  }

  const or4Ha = nonNegFinite(input.extensiveGrasslandHectares)
  if (or4Ha > 0) {
    measures.push({
      code: 'ÖR 4',
      label: 'Extensive permanent grassland management',
      eligibleHectares: Math.round(or4Ha * 10) / 10,
      rateEurPerHa: 115,
      estimatedAnnualEur: Math.round(or4Ha * 115),
    })
  }

  // Prevent double-counting non-productive ÖR 1a strips under productive ÖR 6 arable area
  const productiveArableHa = Math.max(0, arableHa - or1aHa)
  const or6Ha = Math.min(productiveArableHa, nonNegFinite(input.chemicalFreeArableHectares))
  if (or6Ha > 0) {
    measures.push({
      code: 'ÖR 6',
      label: 'Chemical-synthetic pesticide-free arable parcels (mechanical / spot)',
      eligibleHectares: Math.round(or6Ha * 10) / 10,
      rateEurPerHa: 150,
      estimatedAnnualEur: Math.round(or6Ha * 150),
    })
  }

  const or3Ha = nonNegFinite(input.agroforestryHectares)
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
