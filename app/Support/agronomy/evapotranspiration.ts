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
  const tMin = Number(input.tMinC)
  const tMax = Number(input.tMaxC)
  const bbch = Number(input.bbchStage)
  const rain7d = Number(input.effectiveRainfallMm7d)
  const rawCap = Number(input.soilAvailableWaterCapacityMm)
  const rawNfk = Number(input.currentSoilWaterPercentNfk)
  const rawRa = input.extraterrestrialRadiationMmDay !== undefined ? Number(input.extraterrestrialRadiationMmDay) : 14.5

  if (
    !Number.isFinite(tMin) || !Number.isFinite(tMax) || !Number.isFinite(bbch)
    || !Number.isFinite(rain7d) || rain7d < 0
    || !Number.isFinite(rawCap) || rawCap <= 0
    || !Number.isFinite(rawNfk) || rawNfk < 0 || rawNfk > 100
    || !Number.isFinite(rawRa) || rawRa <= 0
  ) {
    return {
      et0MmPerDay: 0,
      cropCoefficientKc: cropKc(input.crop, 50),
      cropEtcMmPerDay: 0,
      sevenDayNetDeficitMm: 0,
      projectedNfkPercent: 0,
      daysUntilStressThreshold: 0,
      recommendedIrrigationMm: 0,
      advisory: 'Invalid weather or soil-moisture probe telemetry: inspect weather station and nFK sensor before automating irrigation.',
    }
  }

  const tLow = Math.min(tMin, tMax)
  const tHigh = Math.max(tMin, tMax)
  const tMean = (tLow + tHigh) / 2
  const tRange = Math.max(1, tHigh - tLow)
  const ra = Math.max(4, rawRa)

  // Hargreaves-Samani FAO-56 ET0 approximation (mm/day); guard freezing mean temps where (tMean + 17.8) <= 0
  const et0 = Math.max(0.4, 0.0023 * ra * Math.max(0, tMean + 17.8) * Math.sqrt(tRange))
  const et0MmPerDay = Math.round(et0 * 100) / 100
  const kc = cropKc(input.crop, bbch)
  const etc = Math.round(et0 * kc * 100) / 100

  const sevenDayDemandMm = etc * 7
  const sevenDayNetDeficitMm = Math.round((sevenDayDemandMm - Math.max(0, rain7d)) * 10) / 10

  const capacityMm = Math.max(30, rawCap)
  const currentMm = (Math.max(0, Math.min(100, rawNfk)) / 100) * capacityMm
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
