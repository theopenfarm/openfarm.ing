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

const VALID_CROPS = new Set<DiseaseRiskInput['crop']>(['winter_wheat', 'potato', 'oilseed_rape'])

export function evaluateCropDiseaseRisk(input: DiseaseRiskInput): {
  crop: string
  overallRisk: 'low' | 'moderate' | 'high_scout_now'
  pathogens: PathogenRiskItem[]
} {
  const pathogens: PathogenRiskItem[] = []
  const bbch = Number(input.bbchStage)
  const avgTempC = Number(input.avgTempC)
  const rh = Number(input.relativeHumidityPercent)
  const rain48 = Number(input.rainfall48hMm)
  const wetness48 = Number(input.leafWetnessHours48h)

  if (
    !VALID_CROPS.has(input.crop)
    || !Number.isFinite(bbch) || bbch < 0 || bbch > 99
    || !Number.isFinite(avgTempC) || avgTempC < -40 || avgTempC > 60
    || !Number.isFinite(rh) || rh < 0 || rh > 100
    || !Number.isFinite(rain48) || rain48 < 0
    || !Number.isFinite(wetness48) || wetness48 < 0
  ) {
    return {
      crop: String(input.crop ?? 'unknown'),
      overallRisk: 'high_scout_now',
      pathogens: [{
        pathogen: 'Telemetry / Crop Validation Guard',
        risk: 'high_scout_now',
        score0To100: 100,
        recommendedCapability: 'plant-disease-detection',
        advisory: 'Invalid crop type or non-finite/out-of-range weather/BBCH telemetry: verify sensor feed and inspect parcel manually.',
      }],
    }
  }

  if (input.crop === 'winter_wheat') {
    // Septoria tritici: optimal 15-22 C + rain splash >= 5 mm + leaf wetness >= 16h
    const tempOk = avgTempC >= 12 && avgTempC <= 24 ? 1 : 0.4
    const sepScore = Math.min(100, Math.round((Math.min(1, rain48 / 12) * 45 + Math.min(1, wetness48 / 24) * 55) * tempOk))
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
    const flowering = bbch >= 61 && bbch <= 69
    const fusScore = flowering
      ? Math.min(100, Math.round((avgTempC >= 16 ? 35 : 15) + Math.min(1, rain48 / 10) * 35 + Math.min(1, rh / 85) * 30))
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
    const tempOpt = avgTempC >= 10 && avgTempC <= 24 ? 1 : 0.35
    const phyScore = Math.min(100, Math.round((Math.min(1, wetness48 / 18) * 60 + (rh >= 88 ? 40 : 15)) * tempOpt))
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
    const budStage = bbch >= 50 && bbch <= 59
    const beetleScore = budStage
      ? Math.min(100, Math.round((avgTempC >= 15 ? 65 : 25) + (rain48 < 2 ? 35 : 5)))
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
