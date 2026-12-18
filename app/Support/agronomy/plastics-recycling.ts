/**
 * Agricultural Plastics Recycling (German ERDE Scheme) & EN 17033 Microplastic Guard.
 */

export interface PlasticsRecyclingInput {
  silageFilmKg: number
  baleNetWrapKg: number
  mulchFilmKg: number
  mulchCertifiedEn17033: boolean
  filmFieldExposureMonths: number
  broomCleanSorted: boolean
}

export interface PlasticsRecyclingEvaluation {
  totalRecyclableKg: number
  microplasticSheddingRisk: 'low' | 'moderate' | 'high'
  erdeCollectionEligible: boolean
  estimatedCo2SavedKg: number
  estimatedRecyclingRebateEur: number
  advisories: string[]
}

export function evaluatePlasticsRecycling(input: PlasticsRecyclingInput): PlasticsRecyclingEvaluation {
  const advisories: string[] = []
  const silage = Number(input.silageFilmKg)
  const netWrap = Number(input.baleNetWrapKg)
  const mulch = Number(input.mulchFilmKg)
  const exposure = Number(input.filmFieldExposureMonths)

  if (
    !Number.isFinite(silage) || silage < 0
    || !Number.isFinite(netWrap) || netWrap < 0
    || !Number.isFinite(mulch) || mulch < 0
    || !Number.isFinite(exposure) || exposure < 0
  ) {
    return {
      totalRecyclableKg: 0,
      microplasticSheddingRisk: 'high',
      erdeCollectionEligible: false,
      estimatedCo2SavedKg: 0,
      estimatedRecyclingRebateEur: 0,
      advisories: ['Invalid plastics weight or field exposure telemetry: verify ERDE batch weights and UV exposure duration before disposal or field incorporation.'],
    }
  }

  const ldpeRecyclableKg = silage + netWrap + (input.mulchCertifiedEn17033 ? 0 : mulch)
  const totalRecyclableKg = Math.round(ldpeRecyclableKg)

  let microplasticSheddingRisk: PlasticsRecyclingEvaluation['microplasticSheddingRisk'] = 'low'
  if (!input.mulchCertifiedEn17033 && mulch > 0 && exposure > 9) {
    microplasticSheddingRisk = 'high'
    advisories.push(`Non-biodegradable LDPE mulch exposed ${exposure} months: high UV embrittlement & soil microplastic shedding risk; lift immediately.`)
  }
  else if (exposure > 14) {
    microplasticSheddingRisk = 'moderate'
    advisories.push('Extended UV exposure on agricultural foil: replace brittle sections before shredding into soil.')
  }

  const erdeCollectionEligible = totalRecyclableKg >= 50 && Boolean(input.broomCleanSorted)
  if (!input.broomCleanSorted && totalRecyclableKg > 0) {
    advisories.push('Sort silage stretch film separately from net wrap and shake off soil (broom-clean) to qualify for ERDE collection.')
  }

  // Recycling LDPE saves ~1.5 kg CO2e per kg virgin polymer
  const estimatedCo2SavedKg = Math.round(totalRecyclableKg * 1.5)
  const estimatedRecyclingRebateEur = erdeCollectionEligible ? Number((totalRecyclableKg * 0.08).toFixed(2)) : 0

  return {
    totalRecyclableKg,
    microplasticSheddingRisk,
    erdeCollectionEligible,
    estimatedCo2SavedKg,
    estimatedRecyclingRebateEur,
    advisories,
  }
}
