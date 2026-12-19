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
 * ASAE D245.6 Modified Chung-Pfost equilibrium moisture content (% wet basis)
 * for cereal grain (hard red wheat constants: A=529.43, B=0.17609, C=50.998)
 * and oilseeds (rapeseed scaling factor ~0.58).
 */
export function estimateGrainEmcPct(ambientTempC: number, ambientRhPct: number, isOilseed = false): number {
  const safeTemp = Number.isFinite(ambientTempC) ? Math.max(-20, Math.min(50, ambientTempC)) : 15
  const safeRh = Number.isFinite(ambientRhPct) ? Math.max(5, Math.min(99, ambientRhPct)) : 99
  const erh = safeRh / 100
  const A = 529.43
  const B = 0.17609
  const C = 50.998
  const inner = -((safeTemp + C) * Math.log(erh)) / A
  const mDb = inner > 0 ? (-1 / B) * Math.log(inner) : 40
  const clampedDb = Math.max(2, Math.min(55, mDb))
  const mWb = (clampedDb / (100 + clampedDb)) * 100
  const adjusted = isOilseed ? mWb * 0.58 : mWb
  return Number(Math.max(2, Math.min(35, adjusted)).toFixed(1))
}

export function calculateGrainDrying(input: GrainDryingInput): GrainDryingResult {
  const cropValid = Object.prototype.hasOwnProperty.call(DEFAULT_TARGET_MOISTURE, input.crop)
  const defaultTarget = cropValid ? DEFAULT_TARGET_MOISTURE[input.crop] : 14.5
  const rawWet = Number(input.wetTonnes)
  const rawInit = Number(input.initialMoisturePct)
  const rawTarget = Number(input.targetMoisturePct ?? defaultTarget)
  const rawPrice = Number(input.energyPriceEurPerKwh ?? 0.11)
  const rawAmbTemp = input.ambientTempC !== undefined ? Number(input.ambientTempC) : 14
  const rawAmbRh = input.ambientRhPct !== undefined ? Number(input.ambientRhPct) : 65

  const coreInputsValid = cropValid
    && Number.isFinite(rawWet) && rawWet > 0
    && Number.isFinite(rawInit) && rawInit >= 5 && rawInit <= 45
    && Number.isFinite(rawTarget) && rawTarget >= 5 && rawTarget <= 25
    && Number.isFinite(rawPrice) && rawPrice >= 0
  const ambientTelemetryValid = Number.isFinite(rawAmbTemp)
    && rawAmbTemp >= -40 && rawAmbTemp <= 60
    && Number.isFinite(rawAmbRh)
    && rawAmbRh >= 0 && rawAmbRh <= 100

  if (!coreInputsValid) {
    return {
      crop: String(input.crop ?? 'unknown'),
      wetTonnes: 0,
      dryTonnes: 0,
      waterRemovedTonnes: 0,
      shrinkagePercent: 0,
      estimatedThermalKwh: 0,
      estimatedDryingCostEur: 0,
      ambientEquilibriumMoisturePct: 30,
      ambientAerationSafe: false,
      advisory: 'Invalid grain drying inputs (crop, tonnes, moisture, or energy price): aeration and dryer schedule blocked fail-closed.',
    }
  }

  const wetT = rawWet
  const mInit = rawInit
  const mTarget = rawTarget
  const kwhPrice = rawPrice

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
    : estimateGrainEmcPct(15, 99, input.crop === 'rapeseed')
  // Hard-lock ambient aeration whenever RH >= 80% (high-humidity/fog rewetting risk) or air EMC >= grain moisture - 0.5%.
  const ambientAerationSafe = ambientTelemetryValid && rawAmbRh < 80 && emc <= mInit - 0.5

  const advisory = !ambientTelemetryValid
    ? 'Invalid ambient temp/RH telemetry: ambient aeration locked out (fail-closed) to prevent grain re-wetting.'
    : rawAmbRh >= 80
      ? `Dry ${wetT} t -> ${dryTonnes} t via heated dryer. Ambient aeration locked out at ${rawAmbRh}% RH (air EMC ${emc}% risks re-wetting).`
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
