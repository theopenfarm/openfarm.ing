/**
 * Soil Compaction & Axle-Load Trafficability Guard (Terranimo-style).
 *
 * Models topsoil contact pressure and 35 cm subsoil vertical stress against
 * texture- and moisture-dependent soil precompression strength (kPa).
 */

export type SoilTextureClass = 'sand' | 'loam' | 'silt' | 'clay'

export interface SoilCompactionInput {
  wheelLoadKn: number
  tirePressureBar: number
  tireWidthMm: number
  soilTexture: SoilTextureClass
  soilMoisturePctFieldCapacity: number
  passesCount?: number
}

export interface SoilCompactionEvaluation {
  status: 'safe' | 'reduce_tire_pressure' | 'block_heavy_machinery'
  topsoilContactPressureKpa: number
  subsoilStress35cmKpa: number
  subsoilStrengthKpa: number
  safetyFactor: number
  recommendedMaxTirePressureBar: number
  estimatedYieldPenaltyPct: number
  guidance: string
}

const BASE_PRECOMPRESSION_KPA: Record<SoilTextureClass, number> = {
  sand: 105,
  loam: 92,
  silt: 78,
  clay: 84,
}

export function evaluateSoilCompaction(input: SoilCompactionInput): SoilCompactionEvaluation {
  const validTexture = Object.prototype.hasOwnProperty.call(BASE_PRECOMPRESSION_KPA, input.soilTexture)
  const numericsOk = [
    input.wheelLoadKn,
    input.tirePressureBar,
    input.tireWidthMm,
    input.soilMoisturePctFieldCapacity,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)
  if (!validTexture || !numericsOk) {
    return {
      status: 'block_heavy_machinery',
      topsoilContactPressureKpa: 0,
      subsoilStress35cmKpa: 0,
      subsoilStrengthKpa: 0,
      safetyFactor: 0,
      recommendedMaxTirePressureBar: 0.8,
      estimatedYieldPenaltyPct: 0,
      guidance: 'Invalid soil texture or non-finite axle/tire/moisture parameters: heavy machinery trafficability blocked.',
    }
  }
  const wheelLoadKn = Math.max(5, input.wheelLoadKn)
  const tireBar = Math.max(0.4, input.tirePressureBar)
  const tireWidthM = Math.max(0.2, input.tireWidthMm / 1000)
  const moisture = Math.max(10, Math.min(120, input.soilMoisturePctFieldCapacity))
  const passes = Math.max(1, Math.round(input.passesCount ?? 1))

  // Mean ground contact pressure rises with inflation pressure and carcass stiffness (~1.25x bar -> kPa)
  const topsoilContactPressureKpa = Number((tireBar * 125 + Math.max(0, wheelLoadKn - 30) * 0.45).toFixed(1))

  // Froehlich / Boussinesq approximation at 35 cm depth (wider tires distribute load better)
  const footprintAreaM2 = Math.max(0.12, (wheelLoadKn / Math.max(40, topsoilContactPressureKpa)) * (0.75 + tireWidthM * 0.4))
  const eqRadiusM = Math.sqrt(footprintAreaM2 / Math.PI)
  const z = 0.35
  const concentrationFactor = moisture >= 85 ? 5 : moisture >= 65 ? 4 : 3
  const attenuation = 1 - Math.pow(z / Math.sqrt(z * z + eqRadiusM * eqRadiusM), concentrationFactor)
  const passMultiplier = 1 + Math.min(0.35, (passes - 1) * 0.08)
  const subsoilStress35cmKpa = Number((topsoilContactPressureKpa * attenuation * passMultiplier).toFixed(1))

  // Precompression strength drops sharply as soil approaches or exceeds field capacity
  const baseStrength = BASE_PRECOMPRESSION_KPA[input.soilTexture]
  const moistureFactor = moisture <= 55 ? 1.15 : Math.max(0.32, 1.15 - ((moisture - 55) / 55) * 0.8)
  const subsoilStrengthKpa = Number((baseStrength * moistureFactor).toFixed(1))
  const safetyFactor = Number((subsoilStrengthKpa / Math.max(1, subsoilStress35cmKpa)).toFixed(2))

  let status: SoilCompactionEvaluation['status'] = 'safe'
  let estimatedYieldPenaltyPct = 0
  let guidance = 'Subsoil vertical stress stays below precompression strength. Field is trafficable.'

  if (safetyFactor < 0.85 || (moisture >= 95 && wheelLoadKn >= 45)) {
    status = 'block_heavy_machinery'
    estimatedYieldPenaltyPct = Number(Math.min(18, (1 - safetyFactor) * 22 + (passes - 1) * 1.2).toFixed(1))
    guidance = 'Defer heavy axle passes until moisture drops below 80% FC or split loads below 35 kN per wheel.'
  }
  else if (safetyFactor < 1.1) {
    status = 'reduce_tire_pressure'
    estimatedYieldPenaltyPct = Number(Math.max(1.5, (1.1 - safetyFactor) * 14).toFixed(1))
    guidance = 'Lower tire inflation pressure with CTIS (<= 0.8-1.0 bar) or switch to wider/dual tires before entry.'
  }

  const recommendedMaxTirePressureBar = Number(
    Math.max(0.6, Math.min(2.2, tireBar * Math.min(1, safetyFactor * 0.92))).toFixed(2),
  )

  return {
    status,
    topsoilContactPressureKpa,
    subsoilStress35cmKpa,
    subsoilStrengthKpa,
    safetyFactor,
    recommendedMaxTirePressureBar,
    estimatedYieldPenaltyPct,
    guidance,
  }
}
