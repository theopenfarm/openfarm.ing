/**
 * Winter Oilseed Rape (Winterraps) Autumn Rosette Readiness,
 * Cabbage Stem Flea Beetle (Rapserdfloh) & Phoma lingam Guard.
 */

export interface OilseedRapeAutumnInput {
  parcelName: string
  leafCount: number
  rootCollarDiameterMm: number
  epicotylLengthCm: number
  fleaBeetlesPerYellowPan3Weeks: number
  phomaLeafSpotIncidencePct: number
}

export interface OilseedRapeAutumnResult {
  parcelName: string
  winterHardiness: 'optimal' | 'underdeveloped' | 'overgrown_winterkill_risk'
  fleaBeetleThresholdExceeded: boolean
  growthRegulatorRecommended: boolean
  phomaActionRequired: boolean
  recommendations: string[]
}

export function evaluateOilseedRapeAutumn(input: OilseedRapeAutumnInput): OilseedRapeAutumnResult {
  const recommendations: string[] = []
  let winterHardiness: OilseedRapeAutumnResult['winterHardiness'] = 'optimal'

  if (input.epicotylLengthCm >= 2.0) {
    winterHardiness = 'overgrown_winterkill_risk'
    recommendations.push(`Epicotyl elongation ${input.epicotylLengthCm} cm >= 2.0 cm exposes growing point to winter frost kill; apply autumn azole growth regulator immediately.`)
  }
  else if (input.leafCount < 8 || input.rootCollarDiameterMm < 8.0) {
    winterHardiness = 'underdeveloped'
    recommendations.push(`Rosette underdeveloped (${input.leafCount} leaves, ${input.rootCollarDiameterMm} mm root collar; target 8-12 leaves and >= 8 mm); avoid aggressive growth regulators and verify boron/sulfur supply.`)
  }
  else {
    recommendations.push(`Pre-winter rosette meets target (${input.leafCount} leaves, ${input.rootCollarDiameterMm} mm collar, ${input.epicotylLengthCm} cm epicotyl).`)
  }

  // German LWK threshold: >= 50 Psylliodes chrysocephala per yellow water pan in 3 weeks
  const fleaBeetleThresholdExceeded = input.fleaBeetlesPerYellowPan3Weeks >= 50
  if (fleaBeetleThresholdExceeded) {
    recommendations.push(`Cabbage stem flea beetle count (${input.fleaBeetlesPerYellowPan3Weeks}/pan in 3 weeks) exceeds >= 50 threshold; inspect petioles for larval entry and check pyrethroid resistance status.`)
  }

  const phomaActionRequired = input.phomaLeafSpotIncidencePct >= 10
  const growthRegulatorRecommended = input.epicotylLengthCm >= 1.5 || (input.leafCount >= 6 && phomaActionRequired)
  if (phomaActionRequired) {
    recommendations.push(`Phoma lingam leaf-spot incidence ${input.phomaLeafSpotIncidencePct}% >= 10% threshold; schedule autumn triazole fungicide/regulator pass.`)
  }

  return {
    parcelName: input.parcelName,
    winterHardiness,
    fleaBeetleThresholdExceeded,
    growthRegulatorRecommended,
    phomaActionRequired,
    recommendations,
  }
}
