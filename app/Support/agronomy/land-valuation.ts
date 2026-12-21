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
  const rawHa = Number(input.hectares)
  const rawBp = Number(input.bodenpunkte)
  const rawBrw = Number(input.regionalBodenrichtwertEurPerM2)
  const rawMargin = Number(input.expectedNetContributionMarginEurPerHa)
  const rawRent = Number(input.askingRentEurPerHa)

  // The parcel is valued as described; a figure out of range is refused, not raised to a plausible one.
  if (
    !Number.isFinite(rawHa) || rawHa <= 0
    || !Number.isFinite(rawBp) || rawBp < 1 || rawBp > 100
    || !Number.isFinite(rawBrw) || rawBrw <= 0
    || !Number.isFinite(rawMargin)
    || !Number.isFinite(rawRent) || rawRent < 0
  ) {
    return {
      estimatedValueEurPerHa: 0,
      totalParcelValueEur: 0,
      sustainableRentCeilingEurPerHa: 0,
      rentExceedsCeiling: true,
      capitalizationYieldPct: 0,
      verdict: 'overpriced_rent',
      guidance: 'Invalid parcel valuation inputs: verify hectares, Bodenpunkte (1-100), Bodenrichtwert, contribution margin, and asking rent.',
    }
  }

  const bp = rawBp
  // Base land value scaled from regional Bodenrichtwert (EUR/m^2 * 10,000 = EUR/ha) adjusted for soil quality relative to 55 BP
  const baseHa = rawBrw * 10_000
  const qualityFactor = 0.65 + (bp / 55) * 0.35
  const irrigationPremium = input.hasIrrigationRight ? 1.15 : 1.0
  const energyPremium = input.hasAgriPvOrWindPotential ? 1.12 : 1.0
  const estimatedValueEurPerHa = Math.round(baseHa * qualityFactor * irrigationPremium * energyPremium)
  const totalParcelValueEur = Math.round(estimatedValueEurPerHa * rawHa)

  // German agricultural economics guideline: sustainable Pachtobergrenze <= 45% of net contribution margin
  const sustainableRentCeilingEurPerHa = Math.round(Math.max(0, rawMargin) * 0.45)
  const rentExceedsCeiling = rawRent > sustainableRentCeilingEurPerHa
  const capitalizationYieldPct = Number(((Math.max(0, rawRent) / Math.max(1, estimatedValueEurPerHa)) * 100).toFixed(2))

  let verdict: LandValuationEvaluation['verdict'] = 'fair_market'
  let guidance = `Asking rent (EUR ${rawRent}/ha) sits within sustainable Pachtobergrenze (EUR ${sustainableRentCeilingEurPerHa}/ha).`
  if (rentExceedsCeiling) {
    verdict = 'overpriced_rent'
    guidance = `Asking rent (EUR ${rawRent}/ha) exceeds sustainable ceiling (EUR ${sustainableRentCeilingEurPerHa}/ha) by EUR ${Math.round(rawRent - sustainableRentCeilingEurPerHa)}/ha.`
  }
  else if (rawRent <= sustainableRentCeilingEurPerHa * 0.8) {
    verdict = 'attractive_lease'
    guidance = `Attractive lease terms: EUR ${Math.round(sustainableRentCeilingEurPerHa - rawRent)}/ha safety margin below Pachtobergrenze.`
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
