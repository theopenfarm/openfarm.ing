/**
 * Barn & Greenhouse Rainwater Harvesting, Cistern Retention & First-Flush Sizing.
 */

export interface RainwaterHarvestInput {
  roofAreaM2: number
  roofMaterial: 'metal_or_glass' | 'clay_tile' | 'green_roof'
  annualRainfallMm: number
  cisternCapacityM3: number
  currentCisternFillM3: number
  dailyWaterDemandM3: number
  potableWaterEurPerM3?: number
}

export interface RainwaterHarvestEvaluation {
  runoffCoefficient: number
  annualHarvestableM3: number
  firstFlushDiverterLiters: number
  droughtAutonomyDays: number
  coverageRatioPct: number
  estimatedAnnualSavingsEur: number
  status: 'ample' | 'low_reserve' | 'undersized_cistern'
  guidance: string
}

const RUNOFF_COEFF: Record<RainwaterHarvestInput['roofMaterial'], number> = {
  metal_or_glass: 0.9,
  clay_tile: 0.8,
  green_roof: 0.45,
}

export function evaluateRainwaterHarvest(input: RainwaterHarvestInput): RainwaterHarvestEvaluation {
  const validMaterial = typeof input.roofMaterial === 'string' && Object.prototype.hasOwnProperty.call(RUNOFF_COEFF, input.roofMaterial)
  const invalid = !validMaterial
    || !Number.isFinite(input.roofAreaM2) || input.roofAreaM2 <= 0
    || !Number.isFinite(input.annualRainfallMm) || input.annualRainfallMm < 0
    || !Number.isFinite(input.cisternCapacityM3) || input.cisternCapacityM3 <= 0
    || !Number.isFinite(input.currentCisternFillM3) || input.currentCisternFillM3 < 0
    || !Number.isFinite(input.dailyWaterDemandM3) || input.dailyWaterDemandM3 <= 0

  if (invalid) {
    return {
      runoffCoefficient: 0,
      annualHarvestableM3: 0,
      firstFlushDiverterLiters: 0,
      droughtAutonomyDays: 0,
      coverageRatioPct: 0,
      estimatedAnnualSavingsEur: 0,
      status: 'low_reserve',
      guidance: !validMaterial
        ? `Unknown roofMaterial "${String(input.roofMaterial)}"; expected metal_or_glass, clay_tile, or green_roof.`
        : 'Non-finite or non-positive rainwater cistern telemetry; verify level sensor and roof area.',
    }
  }

  const coeff = RUNOFF_COEFF[input.roofMaterial]
  const area = input.roofAreaM2
  // 1 mm rain on 1 m^2 = 1 L = 0.001 m^3
  const annualHarvestableM3 = Number(((area * input.annualRainfallMm * coeff) / 1000).toFixed(1))
  // First-flush diverter: ~0.5 L per m^2 of roof to discard dust/bird droppings before sprayer/greenhouse storage
  const firstFlushDiverterLiters = Math.round(area * 0.5)

  const dailyDemand = input.dailyWaterDemandM3
  const annualDemandM3 = dailyDemand * 365
  // Clamp current fill to physical cistern capacity
  const effectiveFillM3 = Math.min(input.cisternCapacityM3, input.currentCisternFillM3)
  const droughtAutonomyDays = Number((effectiveFillM3 / dailyDemand).toFixed(1))
  const coverageRatioPct = Number(Math.min(100, (annualHarvestableM3 / annualDemandM3) * 100).toFixed(1))
  const usableAnnualM3 = Math.min(annualHarvestableM3, annualDemandM3)
  const waterPrice = input.potableWaterEurPerM3 !== undefined && Number.isFinite(input.potableWaterEurPerM3) && input.potableWaterEurPerM3 >= 0
    ? input.potableWaterEurPerM3
    : 2.4
  const estimatedAnnualSavingsEur = Number((usableAnnualM3 * waterPrice).toFixed(2))

  let status: RainwaterHarvestEvaluation['status'] = 'ample'
  let guidance = `Cistern holds ${droughtAutonomyDays} days of autonomy and offsets ${coverageRatioPct}% of annual non-potable demand.`
  if (droughtAutonomyDays < 7) {
    status = 'low_reserve'
    guidance = `Cistern reserve below 7 days (${droughtAutonomyDays} d): prioritize rainwater for low-hardness spray tank fill and switch barn wash to backup supply.`
  }
  else if (input.cisternCapacityM3 < dailyDemand * 14) {
    status = 'undersized_cistern'
    guidance = `Cistern capacity (${input.cisternCapacityM3} m^3) holds under 14 days demand; add modular storage to bridge summer dry spells.`
  }

  return {
    runoffCoefficient: coeff,
    annualHarvestableM3,
    firstFlushDiverterLiters,
    droughtAutonomyDays,
    coverageRatioPct,
    estimatedAnnualSavingsEur,
    status,
    guidance,
  }
}
