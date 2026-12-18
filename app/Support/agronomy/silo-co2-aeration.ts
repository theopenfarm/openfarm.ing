/**
 * Grain Bin / Silo Headspace CO2 Early-Spoilage Detector &
 * Dew-Point Safe Cooling Aeration Fan Controller.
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
  aerationFanAction: 'run_cooling_fan' | 'hold_condensation_risk' | 'hold_already_cool' | 'emergency_turn_and_unload'
  findings: string[]
  recommendations: string[]
}

function calcDewPointC(tempC: number, rhPct: number): number {
  const rh = Math.max(5, Math.min(100, rhPct))
  const a = 17.625
  const b = 243.04
  const gamma = Math.log(rh / 100) + (a * tempC) / (b + tempC)
  return Number(((b * gamma) / (a - gamma)).toFixed(2))
}

export function evaluateSiloCo2Aeration(input: SiloCo2AerationInput): SiloCo2AerationResult {
  const findings: string[] = []
  const recommendations: string[] = []

  const ambientDewPointC = calcDewPointC(input.ambientTempC, input.ambientRelativeHumidityPct)
  const condensationRisk = ambientDewPointC >= input.grainTempC - 1.5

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
  else if (condensationRisk) {
    aerationFanAction = 'hold_condensation_risk'
    findings.push(`Ambient dew point (${ambientDewPointC} C) is too close to grain temperature (${input.grainTempC} C); running fans would condense moisture onto grain.`)
    recommendations.push('Keep aeration fans locked off until cooler, drier night air drops dew point >= 2 C below grain temperature.')
  }
  else if (input.grainTempC > input.ambientTempC + 4 && input.grainTempC > 12) {
    aerationFanAction = 'run_cooling_fan'
    recommendations.push(`Run cooling aeration fan (ambient ${input.ambientTempC} C, dew point ${ambientDewPointC} C) to pull grain mass below 12 C.`)
  }
  else {
    aerationFanAction = 'hold_already_cool'
    recommendations.push(`Grain stable at ${input.grainTempC} C and ${input.headspaceCo2Ppm} ppm CO2.`)
  }

  if (input.grainMoisturePct > 14.5) {
    findings.push(`Grain moisture ${input.grainMoisturePct}% exceeds 14.5% long-term storage ceiling.`)
  }

  return {
    siloId: input.siloId,
    spoilageState,
    ambientDewPointC,
    condensationRisk,
    aerationFanAction,
    findings,
    recommendations,
  }
}
