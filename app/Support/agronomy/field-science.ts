import { canonicalJson, sha256Hex } from '../security/privacy'
import { DEFAULT_BLOSSOM_DAMAGE_C } from './orchard-frost'
import { SOIL_CARBON_T_CO2E_PER_HA } from './soil-carbon-rates'

/**
 * Precision Agronomy Wave 4 Scientific Engines (#12-#16):
 * 1. Orchard & vineyard radiation-frost inversion mixing alarm (`frost-protection`)
 * 2. Radiometric Crop Water Stress Index (CWSI) irrigation planner (`irrigation-analysis`)
 * 3. Soil compaction & axle-load trafficability guard (`soil-compaction`)
 * 4. EU CRCF soil-carbon & regenerative farming MRV ledger
 * 5. Multi-season recurring hotspot cluster analyzer
 */

export interface FrostInversionInput {
  airTempAt1_5mC: number
  inversionTempAt15mC: number
  dewPointC: number
  windSpeedMs: number
  cloudCoverOctas: number
  blossomDamageThresholdC?: number
}

export interface FrostInversionVerdict {
  /** `not_assessed` when a reading is missing or cannot be read; then no figure is given either. */
  risk: 'not_assessed' | 'none' | 'watch' | 'critical_launch_mixing'
  inversionStrengthC: number | null
  estimatedCoolingRateCPerHr: number | null
  hoursUntilDamageThreshold: number | null
  mixingFlightEffective: boolean
  advisory: string
}

export function assessFrostInversionRisk(input: FrostInversionInput): FrostInversionVerdict {
  const threshold = input.blossomDamageThresholdC ?? DEFAULT_BLOSSOM_DAMAGE_C
  const validInputs = Number.isFinite(input.airTempAt1_5mC)
    && Number.isFinite(input.inversionTempAt15mC)
    && Number.isFinite(input.dewPointC)
    && Number.isFinite(input.windSpeedMs) && input.windSpeedMs >= 0
    && Number.isFinite(input.cloudCoverOctas) && input.cloudCoverOctas >= 0 && input.cloudCoverOctas <= 8
    && Number.isFinite(threshold)

  if (!validInputs) {
    return {
      risk: 'not_assessed',
      inversionStrengthC: null,
      estimatedCoolingRateCPerHr: null,
      hoursUntilDamageThreshold: null,
      mixingFlightEffective: false,
      advisory: 'Frost risk was not assessed: a reading is missing or cannot be read. Check the sensors and keep ground frost protection ready.',
    }
  }

  // The limits below are compared with these figures as they are; rounding is for display only.
  const inversion = input.inversionTempAt15mC - input.airTempAt1_5mC
  const inversionStrengthC = Math.round(inversion * 10) / 10
  const clearSkyFactor = Math.max(0.15, (8 - Math.min(8, Math.max(0, input.cloudCoverOctas))) / 8)
  const calmFactor = input.windSpeedMs < 1.5 ? 1.0 : input.windSpeedMs < 3.0 ? 0.5 : 0.15
  // Dry air (sub-zero dew point) accelerates radiative heat loss because latent heat of condensation is absent.
  const dryRadiativeFreeze = input.dewPointC <= threshold - 1.0
  const dryAirMultiplier = dryRadiativeFreeze ? 1.25 : input.dewPointC < 0 ? 1.1 : 1.0
  const coolingRate = 0.9 * clearSkyFactor * calmFactor * dryAirMultiplier

  const deltaToThreshold = input.airTempAt1_5mC - threshold
  const hoursLeft = deltaToThreshold <= 0
    ? 0
    : coolingRate > 0.05 ? deltaToThreshold / coolingRate : null
  const hoursUntilDamageThreshold = hoursLeft === null ? null : Math.round(hoursLeft * 10) / 10

  const mixedCanopyTempC = input.airTempAt1_5mC + 0.45 * inversion
  // The tolerance only absorbs binary rounding: 2.3 less 0.8 is 1.5 C.
  const mixingFlightEffective = inversion >= 1.5 - 1e-9
    && input.windSpeedMs < 2.5
    && input.inversionTempAt15mC > threshold + 1.0
    && mixedCanopyTempC > threshold + 0.5

  let risk: FrostInversionVerdict['risk'] = 'none'
  if (input.airTempAt1_5mC <= threshold + 0.8 || (hoursLeft !== null && hoursLeft <= 1.5))
    risk = 'critical_launch_mixing'
  else if (hoursLeft !== null && hoursLeft <= 4.0)
    risk = 'watch'

  const dryNote = dryRadiativeFreeze ? ` Dry radiative freeze (dew point ${input.dewPointC} C): evaporative sprinkler startup cooling risk.` : ''
  const advisory = risk === 'critical_launch_mixing'
    ? (mixingFlightEffective
        ? `Radiation frost imminent (${input.airTempAt1_5mC} C; +${inversionStrengthC} C warm inversion layer aloft at ${input.inversionTempAt15mC} C). Launch rotor inversion-mixing passes now.${dryNote}`
        : `Freeze risk (${input.airTempAt1_5mC} C) without sufficient warm inversion aloft (${input.inversionTempAt15mC} C at 15 m vs ${threshold} C threshold); activate orchard sprinklers or ground heaters.${dryNote}`)
    : risk === 'watch'
      ? `Frost watch: estimated ${hoursUntilDamageThreshold} h until ${threshold} C threshold.${dryNote}`
      : 'No radiation frost risk in current conditions.'

  return {
    risk,
    inversionStrengthC,
    estimatedCoolingRateCPerHr: Math.round(coolingRate * 100) / 100,
    hoursUntilDamageThreshold,
    mixingFlightEffective,
    advisory,
  }
}

export const CWSI_CROPS = ['orchard', 'vineyard', 'winter_wheat', 'maize', 'potato'] as const

export interface CropWaterStressInput {
  canopyTempC: number
  airTempC: number
  vaporPressureDeficitKpa: number
  cropType: typeof CWSI_CROPS[number]
}

export function computeCropWaterStress(input: CropWaterStressInput): {
  /** Null when a reading is missing or cannot be read. */
  cwsi: number | null
  stressLevel: 'not_assessed' | 'well_watered' | 'mild_deficit' | 'severe_stress'
  recommendedIrrigationMm: number | null
  advisory: string
} {
  if (
    !Number.isFinite(input.canopyTempC)
    || !Number.isFinite(input.airTempC)
    || !Number.isFinite(input.vaporPressureDeficitKpa)
    || input.vaporPressureDeficitKpa < 0
    || !CWSI_CROPS.includes(input.cropType)
  ) {
    return {
      cwsi: null,
      stressLevel: 'not_assessed',
      recommendedIrrigationMm: null,
      advisory: 'Water stress was not assessed: the crop, or a canopy, air or VPD reading, is missing or cannot be read. Check the sensor before irrigating.',
    }
  }
  // Empirical Idso non-water-stressed baseline vs. upper dry canopy limit.
  const lowerBaseline = -1.8 * Math.max(0.2, input.vaporPressureDeficitKpa) + 0.5
  const upperLimit = 3.5
  const measuredDelta = input.canopyTempC - input.airTempC
  const stress = Math.max(0, Math.min(1, (measuredDelta - lowerBaseline) / Math.max(0.5, upperLimit - lowerBaseline)))
  const cwsi = Math.round(stress * 100) / 100

  const stressLevel = stress >= 0.65 ? 'severe_stress' : stress >= 0.35 ? 'mild_deficit' : 'well_watered'
  const baseMm = input.cropType === 'vineyard' ? 12 : input.cropType === 'potato' ? 24 : 18
  const recommendedIrrigationMm = stressLevel === 'well_watered'
    ? 0
    : Math.round(baseMm * stress)

  return {
    cwsi,
    stressLevel,
    recommendedIrrigationMm,
    advisory: recommendedIrrigationMm > 0
      ? `CWSI ${cwsi} (${stressLevel.replace('_', ' ')}): prescribe ${recommendedIrrigationMm} mm targeted zone irrigation.`
      : `CWSI ${cwsi}: canopy transpiration healthy; skip irrigation pass to conserve groundwater.`,
  }
}

export interface SoilTrafficabilityInput {
  rainfallLast72hMm: number
  topsoilMoisturePercent: number
  clayPercent: number
  machineryAxleLoadTonnes: number
}

export function assessSoilTrafficability(input: SoilTrafficabilityInput): {
  /** Null when a reading is missing or cannot be read. */
  trafficabilityScore: number | null
  heavyTractorSafe: boolean
  ofr1OrDroneRecommended: boolean | null
  compactionRisk: 'not_assessed' | 'low' | 'moderate' | 'high_subsoil_damage'
  advisory: string
} {
  if (
    !Number.isFinite(input.rainfallLast72hMm) || input.rainfallLast72hMm < 0
    || !Number.isFinite(input.topsoilMoisturePercent) || input.topsoilMoisturePercent < 0 || input.topsoilMoisturePercent > 100
    || !Number.isFinite(input.clayPercent) || input.clayPercent < 0 || input.clayPercent > 100
    || !Number.isFinite(input.machineryAxleLoadTonnes) || input.machineryAxleLoadTonnes < 0
  ) {
    return {
      trafficabilityScore: null,
      heavyTractorSafe: false,
      ofr1OrDroneRecommended: null,
      compactionRisk: 'not_assessed',
      advisory: 'Trafficability was not assessed: rainfall, moisture, clay or axle load is missing or cannot be read. Keep heavy machinery off until it is.',
    }
  }
  const wetnessPenalty = Math.max(0, input.topsoilMoisturePercent - 22) * 1.4 + input.rainfallLast72hMm * 0.9
  const clayMultiplier = 1 + Math.max(0, input.clayPercent - 15) * 0.015
  const axlePenalty = Math.max(0, input.machineryAxleLoadTonnes - 4) * 3.2
  const rawScore = Math.max(0, Math.min(100, 100 - wetnessPenalty * clayMultiplier - axlePenalty))
  // Shown rounded down, so 54.6 does not read as the 55 it falls short of.
  const score = Math.floor(rawScore)

  const compactionRisk = rawScore < 40 ? 'high_subsoil_damage' : rawScore < 68 ? 'moderate' : 'low'
  const heavyTractorSafe = rawScore >= 55
  const ofr1OrDroneRecommended = !heavyTractorSafe

  return {
    trafficabilityScore: score,
    heavyTractorSafe,
    ofr1OrDroneRecommended,
    compactionRisk,
    advisory: heavyTractorSafe
      ? `Trafficability ${score}/100: soil bearing capacity supports ${input.machineryAxleLoadTonnes} t axle load.`
      : `High subsoil compaction risk (${score}/100 with ${input.machineryAxleLoadTonnes} t axle load): defer heavy tractor pass and use aerial drone or lightweight OFR-1 rover.`,
  }
}

export interface CarbonMrvInput {
  farmName: string
  seasonYear: number
  coverCropHectares: number
  reducedTillageHectares: number
  avoidedHerbicidePassesHa: number
  avoidedNitrogenKg: number
}

export function computeCarbonMrvSummary(input: CarbonMrvInput, now = new Date()) {
  const { seasonYear, coverCropHectares, reducedTillageHectares, avoidedHerbicidePassesHa, avoidedNitrogenKg } = input
  // The figures are sealed with a digest, so one nobody gave must not be sealed as a zero.
  if (!Number.isInteger(seasonYear) || seasonYear < 2000 || seasonYear > 2100)
    throw new RangeError('The carbon summary needs the season year, 2000 to 2100.')
  if (![coverCropHectares, reducedTillageHectares, avoidedHerbicidePassesHa, avoidedNitrogenKg].every(value => Number.isFinite(value) && value >= 0))
    throw new RangeError('The carbon summary needs every area, pass and nitrogen figure as a number of 0 or more.')
  const coverCropTCo2e = Math.round(coverCropHectares * SOIL_CARBON_T_CO2E_PER_HA.coverCrop * 100) / 100
  const reducedTillageTCo2e = Math.round(reducedTillageHectares * SOIL_CARBON_T_CO2E_PER_HA.reducedTillage * 100) / 100
  const avoidedPassesTCo2e = Math.round(avoidedHerbicidePassesHa * 0.0145 * 100) / 100
  const avoidedNitrogenTCo2e = Math.round(avoidedNitrogenKg * 0.0056 * 100) / 100
  const totalTCo2e = Math.round((coverCropTCo2e + reducedTillageTCo2e + avoidedPassesTCo2e + avoidedNitrogenTCo2e) * 100) / 100

  const body = {
    standard: 'EU-CRCF-MRV-v1',
    farmName: String(input.farmName ?? '').trim().slice(0, 120),
    seasonYear,
    coverCropTCo2e,
    reducedTillageTCo2e,
    avoidedPassesTCo2e,
    avoidedNitrogenTCo2e,
    totalTCo2e,
    computedAt: now.toISOString(),
  }

  return {
    ...body,
    auditDigestSha256: sha256Hex(canonicalJson(body)),
  }
}

export interface HistoricalPoint {
  season: string
  kind: string
  x: number
  y: number
}

/**
 * Clusters detections across seasons into persistent spatial hotspots so
 * farmers see recurring weed banks, drainage pockets, or boar entry corners.
 */
export function analyzeRecurringHotspots(
  points: readonly HistoricalPoint[],
  cellSize = 0.15,
): Array<{ gridKey: string, kind: string, count: number, seasons: string[], centerX: number, centerY: number }> {
  const buckets = new Map<string, { kind: string, count: number, seasons: Set<string>, sumX: number, sumY: number }>()
  if (!Number.isFinite(cellSize) || cellSize < 0.02 || cellSize > 1)
    throw new RangeError('The hotspot grid cell must be 0.02 to 1 of the field.')
  if (!points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)))
    throw new RangeError('Every detection needs a readable x and y.')

  for (const pt of points) {
    const gx = Math.floor(pt.x / cellSize)
    const gy = Math.floor(pt.y / cellSize)
    const key = `${pt.kind}:${gx}:${gy}`
    const existing = buckets.get(key)
    if (existing) {
      existing.count++
      existing.seasons.add(pt.season)
      existing.sumX += pt.x
      existing.sumY += pt.y
    }
    else {
      buckets.set(key, { kind: pt.kind, count: 1, seasons: new Set([pt.season]), sumX: pt.x, sumY: pt.y })
    }
  }

  return [...buckets.entries()]
    .filter(([, b]) => b.count >= 2)
    .map(([gridKey, b]) => ({
      gridKey,
      kind: b.kind,
      count: b.count,
      seasons: [...b.seasons].sort(),
      centerX: Math.round((b.sumX / b.count) * 1000) / 1000,
      centerY: Math.round((b.sumY / b.count) * 1000) / 1000,
    }))
    .sort((a, b) => b.count - a.count)
}
