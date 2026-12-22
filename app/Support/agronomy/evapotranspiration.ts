/**
 * FAO-56 Hargreaves Reference Evapotranspiration (`ET0`) & Soil Water-Balance
 * Deficit Irrigation Planner (`nFK` plant-available water %).
 */

export const WATER_BALANCE_CROPS = ['winter_wheat', 'maize', 'potato', 'orchard', 'vineyard'] as const

export interface WaterBalanceInput {
  crop: typeof WATER_BALANCE_CROPS[number]
  bbchStage: number
  tMinC: number
  tMaxC: number
  /** Extraterrestrial radiation for the date and latitude. Without it the midsummer maximum is used. */
  extraterrestrialRadiationMmDay?: number
  effectiveRainfallMm7d: number
  soilAvailableWaterCapacityMm: number
  currentSoilWaterPercentNfk: number
}

/**
 * FAO-56 eq. 21 at the summer solstice, 45 to 60 degrees latitude (16.9 to 17.1 mm/day).
 * It can overstate the water demand of the rest of the year, never understate it.
 */
const MIDSUMMER_RADIATION_MM_DAY = 17.1

export interface WaterBalanceVerdict {
  /** null, like every figure below, when a reading is missing or unreadable. */
  et0MmPerDay: number | null
  radiationSource: 'input' | 'midsummer_maximum'
  cropCoefficientKc: number | null
  cropEtcMmPerDay: number | null
  sevenDayNetDeficitMm: number | null
  projectedNfkPercent: number | null
  daysUntilStressThreshold: number | null
  recommendedIrrigationMm: number | null
  advisory: string
}

function cropKc(crop: WaterBalanceInput['crop'], bbch: number): number {
  const peak = bbch >= 35 && bbch <= 75
  if (crop === 'maize') return peak ? 1.2 : 0.65
  if (crop === 'potato') return peak ? 1.15 : 0.6
  if (crop === 'orchard') return peak ? 1.05 : 0.7
  if (crop === 'vineyard') return peak ? 0.85 : 0.45
  return peak ? 1.15 : 0.55
}

export function computeSoilWaterBalance(input: WaterBalanceInput): WaterBalanceVerdict {
  const tMin = Number(input.tMinC)
  const tMax = Number(input.tMaxC)
  const bbch = Number(input.bbchStage)
  const rain7d = Number(input.effectiveRainfallMm7d)
  const rawCap = Number(input.soilAvailableWaterCapacityMm)
  const rawNfk = Number(input.currentSoilWaterPercentNfk)
  const rawRa = input.extraterrestrialRadiationMmDay !== undefined ? Number(input.extraterrestrialRadiationMmDay) : MIDSUMMER_RADIATION_MM_DAY
  const radiationSource = input.extraterrestrialRadiationMmDay !== undefined ? 'input' : 'midsummer_maximum'

  if (
    !WATER_BALANCE_CROPS.includes(input.crop)
    || !Number.isFinite(tMin) || !Number.isFinite(tMax) || !Number.isFinite(bbch)
    || !Number.isFinite(rain7d) || rain7d < 0
    || !Number.isFinite(rawCap) || rawCap <= 0
    || !Number.isFinite(rawNfk) || rawNfk < 0 || rawNfk > 100
    || !Number.isFinite(rawRa) || rawRa <= 0
  ) {
    return {
      et0MmPerDay: null,
      radiationSource,
      cropCoefficientKc: null,
      cropEtcMmPerDay: null,
      sevenDayNetDeficitMm: null,
      projectedNfkPercent: null,
      daysUntilStressThreshold: null,
      recommendedIrrigationMm: null,
      advisory: 'Not assessed: invalid weather or soil-moisture readings. Check the weather station and nFK sensor before irrigating.',
    }
  }

  const tLow = Math.min(tMin, tMax)
  const tHigh = Math.max(tMin, tMax)
  const tMean = (tLow + tHigh) / 2
  const tRange = Math.max(1, tHigh - tLow)

  // Hargreaves-Samani FAO-56 ET0 approximation (mm/day); guard freezing mean temps where (tMean + 17.8) <= 0
  const et0 = Math.max(0.4, 0.0023 * rawRa * Math.max(0, tMean + 17.8) * Math.sqrt(tRange))
  const kc = cropKc(input.crop, bbch)
  const etc = et0 * kc

  const netDeficitMm = etc * 7 - rain7d
  const capacityMm = rawCap
  const currentMm = (rawNfk / 100) * capacityMm
  const projectedMm = Math.max(0, Math.min(capacityMm, currentMm - netDeficitMm))
  const projectedNfk = (projectedMm / capacityMm) * 100

  // Stress onset at 45% nFK for sensitive crops
  const stressFloorMm = capacityMm * 0.45
  const mmAboveStress = Math.max(0, currentMm - stressFloorMm)
  const daysUntilStressThreshold = etc > 0.1 ? Math.round((mmAboveStress / etc) * 10) / 10 : 30

  const recommendedIrrigationMm = projectedNfk < 50
    ? Math.max(5, Math.round(capacityMm * 0.75 - projectedMm))
    : 0

  const projectedNfkPercent = Math.round(projectedNfk)
  const cropEtcMmPerDay = Math.round(etc * 100) / 100

  return {
    et0MmPerDay: Math.round(et0 * 100) / 100,
    radiationSource,
    cropCoefficientKc: kc,
    cropEtcMmPerDay,
    sevenDayNetDeficitMm: Math.round(netDeficitMm * 10) / 10,
    projectedNfkPercent,
    daysUntilStressThreshold,
    recommendedIrrigationMm,
    advisory: recommendedIrrigationMm > 0
      ? `Projected soil water drops to ${projectedNfkPercent}% nFK (ETc ${cropEtcMmPerDay} mm/d): schedule ${recommendedIrrigationMm} mm targeted irrigation.`
      : `Soil moisture healthy (${projectedNfkPercent}% nFK projected over 7 days; ${daysUntilStressThreshold} d to stress threshold).`,
  }
}
