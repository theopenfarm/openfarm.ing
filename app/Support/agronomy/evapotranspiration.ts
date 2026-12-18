/**
 * FAO-56 Hargreaves Reference Evapotranspiration (`ET0`) & Soil Water-Balance
 * Deficit Irrigation Planner (`nFK` plant-available water %).
 */

export interface WaterBalanceInput {
  crop: 'winter_wheat' | 'maize' | 'potato' | 'orchard' | 'vineyard'
  bbchStage: number
  tMinC: number
  tMaxC: number
  extraterrestrialRadiationMmDay?: number
  effectiveRainfallMm7d: number
  soilAvailableWaterCapacityMm: number
  currentSoilWaterPercentNfk: number
}

export interface WaterBalanceVerdict {
  et0MmPerDay: number
  cropCoefficientKc: number
  cropEtcMmPerDay: number
  sevenDayNetDeficitMm: number
  projectedNfkPercent: number
  daysUntilStressThreshold: number
  recommendedIrrigationMm: number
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
  const tMean = (input.tMinC + input.tMaxC) / 2
  const tRange = Math.max(1, input.tMaxC - input.tMinC)
  const ra = Math.max(4, input.extraterrestrialRadiationMmDay ?? 14.5)

  // Hargreaves-Samani FAO-56 ET0 approximation (mm/day)
  const et0 = Math.max(0.4, 0.0023 * ra * (tMean + 17.8) * Math.sqrt(tRange))
  const et0MmPerDay = Math.round(et0 * 100) / 100
  const kc = cropKc(input.crop, input.bbchStage)
  const etc = Math.round(et0 * kc * 100) / 100

  const sevenDayDemandMm = etc * 7
  const sevenDayNetDeficitMm = Math.round((sevenDayDemandMm - Math.max(0, input.effectiveRainfallMm7d)) * 10) / 10

  const capacityMm = Math.max(30, input.soilAvailableWaterCapacityMm)
  const currentMm = (Math.max(0, Math.min(100, input.currentSoilWaterPercentNfk)) / 100) * capacityMm
  const projectedMm = Math.max(0, Math.min(capacityMm, currentMm - sevenDayNetDeficitMm))
  const projectedNfkPercent = Math.round((projectedMm / capacityMm) * 100)

  // Stress onset at 45% nFK for sensitive crops
  const stressFloorMm = capacityMm * 0.45
  const mmAboveStress = Math.max(0, currentMm - stressFloorMm)
  const daysUntilStressThreshold = etc > 0.1 ? Math.round((mmAboveStress / etc) * 10) / 10 : 30

  const recommendedIrrigationMm = projectedNfkPercent < 50
    ? Math.max(5, Math.round(capacityMm * 0.75 - projectedMm))
    : 0

  return {
    et0MmPerDay,
    cropCoefficientKc: kc,
    cropEtcMmPerDay: etc,
    sevenDayNetDeficitMm,
    projectedNfkPercent,
    daysUntilStressThreshold,
    recommendedIrrigationMm,
    advisory: recommendedIrrigationMm > 0
      ? `Projected soil water drops to ${projectedNfkPercent}% nFK (ETc ${etc} mm/d): schedule ${recommendedIrrigationMm} mm targeted irrigation.`
      : `Soil moisture healthy (${projectedNfkPercent}% nFK projected over 7 days; ${daysUntilStressThreshold} d to stress threshold).`,
  }
}
