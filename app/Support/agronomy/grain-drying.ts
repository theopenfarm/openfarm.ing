/**
 * Grain Drying, Psychrometric Equilibrium Moisture (EMC) & Shrinkage Calculator (Getreidetrocknung).
 *
 * Computes wet-to-dry weight shrinkage (Trocknungsschwund), thermal drying kWh & EUR
 * cost, and safe ambient aeration gating (blocks aeration if ambient air EMC exceeds
 * stored grain moisture, which would re-wet the silo).
 */

export interface GrainDryingInput {
  crop: 'wheat' | 'barley' | 'maize' | 'rapeseed'
  wetTonnes: number
  initialMoisturePct: number
  targetMoisturePct?: number
  energyPriceEurPerKwh?: number
  ambientTempC?: number
  ambientRhPct?: number
}

export interface GrainDryingResult {
  crop: string
  wetTonnes: number
  dryTonnes: number
  waterRemovedTonnes: number
  shrinkagePercent: number
  estimatedThermalKwh: number
  estimatedDryingCostEur: number
  ambientEquilibriumMoisturePct: number
  ambientAerationSafe: boolean
  advisory: string
}

const DEFAULT_TARGET_MOISTURE: Record<GrainDryingInput['crop'], number> = {
  wheat: 14.0,
  barley: 14.0,
  maize: 14.5,
  rapeseed: 8.5,
}

/**
 * Simplified Chung-Pfost equilibrium moisture content (%) approximation for cereal grain.
 */
export function estimateGrainEmcPct(ambientTempC: number, ambientRhPct: number, isOilseed = false): number {
  const safeTemp = Number.isFinite(ambientTempC) ? Math.max(-20, Math.min(50, ambientTempC)) : 15
  const safeRh = Number.isFinite(ambientRhPct) ? Math.max(10, Math.min(98, ambientRhPct)) : 98
  const rh = safeRh / 100
  const tFactor = Math.max(0.7, 1 - (safeTemp - 15) * 0.008)
  const baseCereal = (6.5 + 11.5 * (rh ** 1.6)) * tFactor
  return Number((isOilseed ? baseCereal * 0.62 : baseCereal).toFixed(1))
}

export function calculateGrainDrying(input: GrainDryingInput): GrainDryingResult {
  const defaultTarget = Object.prototype.hasOwnProperty.call(DEFAULT_TARGET_MOISTURE, input.crop)
    ? DEFAULT_TARGET_MOISTURE[input.crop]
    : 14.5
  const rawWet = Number(input.wetTonnes)
  const rawInit = Number(input.initialMoisturePct)
  const rawTarget = Number(input.targetMoisturePct ?? defaultTarget)
  const rawPrice = Number(input.energyPriceEurPerKwh ?? 0.11)
  const rawAmbTemp = input.ambientTempC !== undefined ? Number(input.ambientTempC) : 14
  const rawAmbRh = input.ambientRhPct !== undefined ? Number(input.ambientRhPct) : 65
  const ambientTelemetryValid = Number.isFinite(rawAmbTemp) && Number.isFinite(rawAmbRh) && rawAmbRh >= 0 && rawAmbRh <= 100

  const wetT = Math.max(0.1, Number.isFinite(rawWet) ? rawWet : 1)
  const mInit = Math.max(5, Math.min(45, Number.isFinite(rawInit) ? rawInit : defaultTarget))
  const mTarget = Math.max(5, Math.min(20, Number.isFinite(rawTarget) ? rawTarget : defaultTarget))
  const kwhPrice = Math.max(0.02, Number.isFinite(rawPrice) ? rawPrice : 0.11)

  const dryTonnes = mInit <= mTarget
    ? wetT
    : Number((wetT * ((100 - mInit) / (100 - mTarget))).toFixed(2))
  const waterRemovedTonnes = Number(Math.max(0, wetT - dryTonnes).toFixed(2))
  const shrinkagePercent = Number(((waterRemovedTonnes / wetT) * 100).toFixed(2))

  // ~1.35 kWh thermal energy required per kg of water evaporated in continuous-flow grain dryers.
  const estimatedThermalKwh = Math.round(waterRemovedTonnes * 1000 * 1.35)
  const estimatedDryingCostEur = Number((estimatedThermalKwh * kwhPrice).toFixed(2))

  const emc = ambientTelemetryValid
    ? estimateGrainEmcPct(rawAmbTemp, rawAmbRh, input.crop === 'rapeseed')
    : estimateGrainEmcPct(15, 98, input.crop === 'rapeseed')
  const ambientAerationSafe = ambientTelemetryValid && emc <= mInit - 0.5

  const advisory = !ambientTelemetryValid
    ? `Invalid ambient temp/RH telemetry: ambient aeration locked out (fail-closed) to prevent grain re-wetting.`
    : mInit <= mTarget
      ? `Grain (${mInit}%) is already at or below safe storage moisture (${mTarget}%).`
      : ambientAerationSafe
        ? `Dry ${wetT} t -> ${dryTonnes} t (${waterRemovedTonnes} t water). Ambient aeration is safe (air EMC ${emc}% < grain ${mInit}%).`
        : `Dry ${wetT} t -> ${dryTonnes} t via heated dryer. Do NOT run ambient-only aeration now (air EMC ${emc}% would re-wet grain).`

  return {
    crop: input.crop,
    wetTonnes: wetT,
    dryTonnes,
    waterRemovedTonnes,
    shrinkagePercent,
    estimatedThermalKwh,
    estimatedDryingCostEur,
    ambientEquilibriumMoisturePct: emc,
    ambientAerationSafe,
    advisory,
  }
}
