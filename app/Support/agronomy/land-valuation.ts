/**
 * Agricultural Land Valuation (German Ackerzahl / Bodenpunkte) & Sustainable Lease-Cap Analyzer.
 */

export interface LandValuationInput {
  hectares: number
  bodenpunkte: number // German Ackerzahl 1..100
  regionalBodenrichtwertEurPerM2: number
  hasIrrigationRight: boolean
  hasAgriPvOrWindPotential: boolean
  expectedNetContributionMarginEurPerHa: number
  askingRentEurPerHa: number
}

export interface LandValuationEvaluation {
  estimatedValueEurPerHa: number
  totalParcelValueEur: number
  sustainableRentCeilingEurPerHa: number
  rentExceedsCeiling: boolean
  capitalizationYieldPct: number
  verdict: 'attractive_lease' | 'fair_market' | 'overpriced_rent'
  guidance: string
}

export function evaluateLandValuation(input: LandValuationInput): LandValuationEvaluation {
  const bp = Math.max(10, Math.min(100, input.bodenpunkte))
  // Base land value scaled from regional Bodenrichtwert (EUR/m^2 * 10,000 = EUR/ha) adjusted for soil quality relative to 55 BP
  const baseHa = Math.max(0.5, input.regionalBodenrichtwertEurPerM2) * 10_000
  const qualityFactor = 0.65 + (bp / 55) * 0.35
  const irrigationPremium = input.hasIrrigationRight ? 1.15 : 1.0
  const energyPremium = input.hasAgriPvOrWindPotential ? 1.12 : 1.0
  const estimatedValueEurPerHa = Math.round(baseHa * qualityFactor * irrigationPremium * energyPremium)
  const totalParcelValueEur = Math.round(estimatedValueEurPerHa * Math.max(0.1, input.hectares))

  // German agricultural economics guideline: sustainable Pachtobergrenze <= 45% of net contribution margin
  const sustainableRentCeilingEurPerHa = Math.round(Math.max(0, input.expectedNetContributionMarginEurPerHa) * 0.45)
  const rentExceedsCeiling = input.askingRentEurPerHa > sustainableRentCeilingEurPerHa
  const capitalizationYieldPct = Number(((Math.max(0, input.askingRentEurPerHa) / Math.max(1, estimatedValueEurPerHa)) * 100).toFixed(2))

  let verdict: LandValuationEvaluation['verdict'] = 'fair_market'
  let guidance = `Asking rent (EUR ${input.askingRentEurPerHa}/ha) sits within sustainable Pachtobergrenze (EUR ${sustainableRentCeilingEurPerHa}/ha).`
  if (rentExceedsCeiling) {
    verdict = 'overpriced_rent'
    guidance = `Asking rent (EUR ${input.askingRentEurPerHa}/ha) exceeds sustainable ceiling (EUR ${sustainableRentCeilingEurPerHa}/ha) by EUR ${Math.round(input.askingRentEurPerHa - sustainableRentCeilingEurPerHa)}/ha.`
  }
  else if (input.askingRentEurPerHa <= sustainableRentCeilingEurPerHa * 0.8) {
    verdict = 'attractive_lease'
    guidance = `Attractive lease terms: EUR ${Math.round(sustainableRentCeilingEurPerHa - input.askingRentEurPerHa)}/ha safety margin below Pachtobergrenze.`
  }

  return {
    estimatedValueEurPerHa,
    totalParcelValueEur,
    sustainableRentCeilingEurPerHa,
    rentExceedsCeiling,
    capitalizationYieldPct,
    verdict,
    guidance,
  }
}
