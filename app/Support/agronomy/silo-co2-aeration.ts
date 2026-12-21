/**
 * Grain Bin / Silo Headspace CO2 Early-Spoilage Detector &
 * Dew-Point + EMC Rewetting Safe Cooling Aeration Fan Controller.
 */

export interface SiloCo2AerationInput {
  siloId: string
  headspaceCo2Ppm: number
  grainTempC: number
  grainMoisturePct: number
  ambientTempC: number
  ambientRelativeHumidityPct: number
}

export interface SiloCo2AerationResult {
  siloId: string
  spoilageState: 'normal' | 'early_respiration_watch' | 'active_spoilage_outbreak'
  ambientDewPointC: number
  condensationRisk: boolean
  rewettingRisk: boolean
  aerationFanAction: 'run_cooling_fan' | 'hold_condensation_risk' | 'hold_already_cool' | 'emergency_turn_and_unload'
  findings: string[]
  recommendations: string[]
}

function calcDewPointC(tempC: number, rhPct: number): number {
  const safeTemp = Math.max(-60, Math.min(80, tempC))
  const rh = Math.max(5, Math.min(100, rhPct))
  const a = 17.625
  const b = 243.04
  const gamma = Math.log(rh / 100) + (a * safeTemp) / (b + safeTemp)
  return Number(((b * gamma) / (a - gamma)).toFixed(2))
}

/**
 * Equilibrium moisture content of wheat, per cent wet basis, from the ASAE
 * D245.6 Modified Chung-Pfost equation. With these constants the equation
 * gives moisture directly in per cent dry basis.
 */
export function calcCerealEmcWetBasisPct(tempC: number, rhPct: number): number {
  const rh = Math.min(0.995, Math.max(0.05, rhPct / 100))
  const safeT = Math.max(-20, Math.min(60, tempC))
  const A = 610.34
  const B = 0.1553
  const C = 93.213
  const dryBasisPct = Math.max(2, (-1 / B) * Math.log((-(safeT + C) / A) * Math.log(rh)))
  return Number(((dryBasisPct / (100 + dryBasisPct)) * 100).toFixed(2))
}

export function evaluateSiloCo2Aeration(input: SiloCo2AerationInput): SiloCo2AerationResult {
  const findings: string[] = []
  const recommendations: string[] = []
  const siloId = String(input.siloId ?? 'silo').trim().slice(0, 80)

  const invalid = !Number.isFinite(input.headspaceCo2Ppm) || input.headspaceCo2Ppm < 0
    || !Number.isFinite(input.grainTempC) || input.grainTempC < -50 || input.grainTempC > 80
    || !Number.isFinite(input.grainMoisturePct) || input.grainMoisturePct < 0 || input.grainMoisturePct > 100
    || !Number.isFinite(input.ambientTempC) || input.ambientTempC < -50 || input.ambientTempC > 80
    || !Number.isFinite(input.ambientRelativeHumidityPct) || input.ambientRelativeHumidityPct < 0 || input.ambientRelativeHumidityPct > 100

  if (invalid) {
    return {
      siloId,
      spoilageState: 'active_spoilage_outbreak',
      ambientDewPointC: 0,
      condensationRisk: true,
      rewettingRisk: true,
      aerationFanAction: 'hold_condensation_risk',
      findings: ['Non-finite or out-of-range silo CO2/temperature/humidity telemetry; holding aeration fan fail-closed.'],
      recommendations: ['Inspect silo headspace CO2 probe and grain temperature cable manually before operating aeration fans.'],
    }
  }

  const ambientDewPointC = calcDewPointC(input.ambientTempC, input.ambientRelativeHumidityPct)
  const condensationRisk = ambientDewPointC >= input.grainTempC - 1.5
  // Equilibrium Moisture Content (EMC) rewetting physics: block whenever ambient EMC exceeds grain
  // moisture - 0.5% or ambient RH >= 85% (fog/rain), regardless of whether grain is already > 15%.
  const ambientEmcPct = calcCerealEmcWetBasisPct(input.ambientTempC, input.ambientRelativeHumidityPct)
  const rewettingRisk = input.ambientRelativeHumidityPct >= 85 || ambientEmcPct > input.grainMoisturePct - 0.5

  let spoilageState: SiloCo2AerationResult['spoilageState'] = 'normal'
  if (input.headspaceCo2Ppm >= 1500) {
    spoilageState = 'active_spoilage_outbreak'
    findings.push(`CRITICAL: Silo headspace CO2 ${input.headspaceCo2Ppm} ppm (>= 1500 ppm) indicates active mold or weevil outbreak.`)
  }
  else if (input.headspaceCo2Ppm >= 600) {
    spoilageState = 'early_respiration_watch'
    findings.push(`Elevated headspace CO2 (${input.headspaceCo2Ppm} ppm >= 600 ppm) signals incipient fungal/insect respiration before temperature cables rise.`)
  }

  let aerationFanAction: SiloCo2AerationResult['aerationFanAction'] = 'hold_already_cool'
  if (spoilageState === 'active_spoilage_outbreak') {
    aerationFanAction = 'emergency_turn_and_unload'
    recommendations.push('Turn grain into a clean bin, sample for mycotoxins/insects, and cool below 12 C immediately.')
  }
  else if (condensationRisk || rewettingRisk) {
    aerationFanAction = 'hold_condensation_risk'
    if (condensationRisk) {
      findings.push(`Ambient dew point (${ambientDewPointC} C) is too close to grain temperature (${input.grainTempC} C); running fans would condense moisture onto grain.`)
    }
    if (rewettingRisk) {
      findings.push(input.ambientRelativeHumidityPct >= 85
        ? `Ambient relative humidity ${input.ambientRelativeHumidityPct}% (>= 85%) would rewet stored grain at ${input.grainMoisturePct}% moisture.`
        : `Ambient air would bring grain to ${ambientEmcPct}% moisture, above the grain's own ${input.grainMoisturePct}% less 0.5 points, so it would rewet it.`)
    }
    recommendations.push('Keep aeration fans locked off until cooler, drier air drops ambient RH < 75% and dew point >= 2 C below grain temperature.')
  }
  else if (input.grainTempC > input.ambientTempC + 4 && input.grainTempC > 12) {
    aerationFanAction = 'run_cooling_fan'
    recommendations.push(`Run cooling aeration fan (ambient ${input.ambientTempC} C, RH ${input.ambientRelativeHumidityPct}%, dew point ${ambientDewPointC} C) to pull grain mass below 12 C.`)
  }
  else {
    aerationFanAction = 'hold_already_cool'
    recommendations.push(`Grain stable at ${input.grainTempC} C and ${input.headspaceCo2Ppm} ppm CO2.`)
  }

  if (input.grainMoisturePct > 14.5) {
    findings.push(`Grain moisture ${input.grainMoisturePct}% exceeds 14.5% long-term storage ceiling.`)
  }

  return {
    siloId,
    spoilageState,
    ambientDewPointC,
    condensationRisk,
    rewettingRisk,
    aerationFanAction,
    findings,
    recommendations,
  }
}
