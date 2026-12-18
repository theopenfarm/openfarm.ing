/**
 * Pasture Liver-Fluke (Fasciola hepatica) Ollerenshaw Wetness-Index Forecast.
 *
 * Computes the Ollerenshaw monthly index Mt = ((R - PET + 125) * n) / 25
 * to forecast Galba truncatula mud-snail habitat expansion on wet pastures.
 */

export interface LiverFlukeForecastInput {
  pastureName: string
  monthlyRainfallMm: number
  monthlyEvapotranspirationMm: number
  rainDaysPerMonth: number
  meanTempC: number
  standingWaterOrDitchMarginPresent: boolean
  species: 'sheep' | 'cattle' | 'goats'
}

export interface LiverFlukeForecastResult {
  pastureName: string
  ollerenshawMt: number
  flukeRiskLevel: 'low' | 'moderate' | 'high' | 'acute_outbreak_risk'
  grazingAdvice: string
  recommendations: string[]
}

export function evaluateLiverFlukeForecast(input: LiverFlukeForecastInput): LiverFlukeForecastResult {
  const recommendations: string[] = []
  // Galba truncatula snail development requires mean temperature >= 10 C
  const rawMt = input.meanTempC < 10
    ? 0
    : Math.max(0, ((input.monthlyRainfallMm - input.monthlyEvapotranspirationMm + 125) * input.rainDaysPerMonth) / 25)
  const ollerenshawMt = Number(Math.min(100, rawMt).toFixed(1))

  let flukeRiskLevel: LiverFlukeForecastResult['flukeRiskLevel'] = 'low'
  if (ollerenshawMt >= 75 || (ollerenshawMt >= 55 && input.standingWaterOrDitchMarginPresent)) {
    flukeRiskLevel = input.species === 'sheep' ? 'acute_outbreak_risk' : 'high'
  }
  else if (ollerenshawMt >= 45 || (ollerenshawMt >= 30 && input.standingWaterOrDitchMarginPresent)) {
    flukeRiskLevel = 'moderate'
  }

  let grazingAdvice = 'Standard rotational grazing permitted.'
  if (flukeRiskLevel === 'acute_outbreak_risk' || flukeRiskLevel === 'high') {
    grazingAdvice = 'Fence off wet rushy areas and ditch margins immediately; rotate susceptible stock to dry upland paddocks.'
    recommendations.push(`Ollerenshaw Mt=${ollerenshawMt} indicates high mud-snail metacercariae contamination risk on wet margins.`)
    recommendations.push('Submit pooled coproantigen ELISA or fecal sedimentation samples before selecting targeted flukicide (avoid unnecessary triclabendazole resistance).')
  }
  else if (flukeRiskLevel === 'moderate') {
    grazingAdvice = 'Monitor wet hollows and schedule autumn fecal sedimentation screening.'
    recommendations.push(`Moderate wetness index (Mt=${ollerenshawMt}); improve drinking-trough drainage to shrink snail habitat.`)
  }
  else {
    recommendations.push(`Low liver-fluke development pressure (Mt=${ollerenshawMt}, temp ${input.meanTempC} C).`)
  }

  return {
    pastureName: input.pastureName,
    ollerenshawMt,
    flukeRiskLevel,
    grazingAdvice,
    recommendations,
  }
}
