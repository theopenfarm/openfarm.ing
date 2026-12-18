/**
 * Weather-Driven Fungal Disease & Pest Infection-Pressure Models.
 *
 * Deterministic early-warning indices for European arable crops:
 * - Winter Wheat `Septoria tritici` (rain splash + prolonged leaf wetness)
 * - Winter Wheat `Fusarium` Head Blight (wet flowering BBCH 61-69)
 * - Potato `Phytophthora infestans` Late Blight (consecutive >=90% RH hours)
 * - Oilseed Rape Pollen Beetle (`Rapsglanzkäfer`, warm bud stage BBCH 51-57)
 */

export interface DiseaseRiskInput {
  crop: 'winter_wheat' | 'potato' | 'oilseed_rape'
  bbchStage: number
  avgTempC: number
  relativeHumidityPercent: number
  rainfall48hMm: number
  leafWetnessHours48h: number
}

export interface PathogenRiskItem {
  pathogen: string
  risk: 'low' | 'moderate' | 'high_scout_now'
  score0To100: number
  recommendedCapability: 'plant-disease-detection' | 'pest-monitoring'
  advisory: string
}

export function evaluateCropDiseaseRisk(input: DiseaseRiskInput): {
  crop: string
  overallRisk: 'low' | 'moderate' | 'high_scout_now'
  pathogens: PathogenRiskItem[]
} {
  const pathogens: PathogenRiskItem[] = []

  if (input.crop === 'winter_wheat') {
    // Septoria tritici: optimal 15-22 C + rain splash >= 5 mm + leaf wetness >= 16h
    const tempOk = input.avgTempC >= 12 && input.avgTempC <= 24 ? 1 : 0.4
    const sepScore = Math.min(100, Math.round((Math.min(1, input.rainfall48hMm / 12) * 45 + Math.min(1, input.leafWetnessHours48h / 24) * 55) * tempOk))
    const sepRisk: PathogenRiskItem['risk'] = sepScore >= 68 ? 'high_scout_now' : sepScore >= 40 ? 'moderate' : 'low'
    pathogens.push({
      pathogen: 'Septoria tritici (leaf blotch)',
      risk: sepRisk,
      score0To100: sepScore,
      recommendedCapability: 'plant-disease-detection',
      advisory: sepRisk === 'high_scout_now'
        ? 'High Septoria rain-splash infection pressure: schedule multispectral leaf-disease scouting within 48h.'
        : 'Septoria pressure manageable; continue standard cadence.',
    })

    // Fusarium Head Blight: critical strictly during flowering BBCH 61-69 + warm & wet
    const flowering = input.bbchStage >= 61 && input.bbchStage <= 69
    const fusScore = flowering
      ? Math.min(100, Math.round((input.avgTempC >= 16 ? 35 : 15) + Math.min(1, input.rainfall48hMm / 10) * 35 + Math.min(1, input.relativeHumidityPercent / 85) * 30))
      : 10
    const fusRisk: PathogenRiskItem['risk'] = fusScore >= 70 ? 'high_scout_now' : fusScore >= 45 ? 'moderate' : 'low'
    pathogens.push({
      pathogen: 'Fusarium graminearum (head blight)',
      risk: fusRisk,
      score0To100: fusScore,
      recommendedCapability: 'plant-disease-detection',
      advisory: fusRisk === 'high_scout_now'
        ? 'Flowering wheat (BBCH 61-69) + warm rain: critical Fusarium ear-infection risk.'
        : flowering
          ? 'Monitor rainfall during remaining flowering days.'
          : 'Outside flowering susceptibility window.',
    })
  }
  else if (input.crop === 'potato') {
    const tempOpt = input.avgTempC >= 10 && input.avgTempC <= 24 ? 1 : 0.35
    const phyScore = Math.min(100, Math.round((Math.min(1, input.leafWetnessHours48h / 18) * 60 + (input.relativeHumidityPercent >= 88 ? 40 : 15)) * tempOpt))
    const phyRisk: PathogenRiskItem['risk'] = phyScore >= 70 ? 'high_scout_now' : phyScore >= 42 ? 'moderate' : 'low'
    pathogens.push({
      pathogen: 'Phytophthora infestans (late blight)',
      risk: phyRisk,
      score0To100: phyScore,
      recommendedCapability: 'plant-disease-detection',
      advisory: phyRisk === 'high_scout_now'
        ? 'High Late Blight sporulation pressure: launch immediate thermal/RGB canopy scan to isolate primary foci.'
        : 'Low to moderate blight pressure.',
    })
  }
  else {
    const budStage = input.bbchStage >= 50 && input.bbchStage <= 59
    const beetleScore = budStage
      ? Math.min(100, Math.round((input.avgTempC >= 15 ? 65 : 25) + (input.rainfall48hMm < 2 ? 35 : 5)))
      : 15
    const beetleRisk: PathogenRiskItem['risk'] = beetleScore >= 70 ? 'high_scout_now' : beetleScore >= 40 ? 'moderate' : 'low'
    pathogens.push({
      pathogen: 'Brassicogethes aeneus (Rapsglanzkäfer / pollen beetle)',
      risk: beetleRisk,
      score0To100: beetleScore,
      recommendedCapability: 'pest-monitoring',
      advisory: beetleRisk === 'high_scout_now'
        ? 'Warm dry bud-stage window (BBCH 50-59): high pollen beetle flight activity. Scout headlands now.'
        : 'Outside peak bud-stage beetle migration conditions.',
    })
  }

  const overallRisk = pathogens.some(p => p.risk === 'high_scout_now')
    ? 'high_scout_now'
    : pathogens.some(p => p.risk === 'moderate')
      ? 'moderate'
      : 'low'

  return {
    crop: input.crop,
    overallRisk,
    pathogens,
  }
}
