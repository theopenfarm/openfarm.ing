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
  const invalid = !Number.isFinite(input.leafCount) || input.leafCount < 0
    || !Number.isFinite(input.rootCollarDiameterMm) || input.rootCollarDiameterMm < 0
    || !Number.isFinite(input.epicotylLengthCm) || input.epicotylLengthCm < 0
    || !Number.isFinite(input.fleaBeetlesPerYellowPan3Weeks) || input.fleaBeetlesPerYellowPan3Weeks < 0
    || !Number.isFinite(input.phomaLeafSpotIncidencePct) || input.phomaLeafSpotIncidencePct < 0

  if (invalid) {
    return {
      parcelName: input.parcelName,
      winterHardiness: 'underdeveloped',
      fleaBeetleThresholdExceeded: false,
      growthRegulatorRecommended: false,
      phomaActionRequired: false,
      recommendations: ['Invalid oilseed rape scouting measurements; re-measure rosette leaves, root collar, and yellow water pan counts.'],
    }
  }

  let winterHardiness: OilseedRapeAutumnResult['winterHardiness'] = 'optimal'
  if (input.epicotylLengthCm >= 2.0) {
    winterHardiness = 'overgrown_winterkill_risk'
    recommendations.push(`Epicotyl elongation ${input.epicotylLengthCm} cm >= 2.0 cm exposes growing point to winter frost kill; apply autumn azole growth regulator immediately.`)
  }
  else if (input.leafCount > 12) {
    winterHardiness = 'overgrown_winterkill_risk'
    recommendations.push(`Rosette too far advanced (${input.leafCount} leaves; target 8-12) before winter; apply an autumn azole growth regulator to hold it back.`)
  }
  else if (input.leafCount < 8 || input.rootCollarDiameterMm < 8.0) {
    winterHardiness = 'underdeveloped'
    recommendations.push(`Rosette underdeveloped (${input.leafCount} leaves, ${input.rootCollarDiameterMm} mm root collar; target 8-12 leaves and >= 8 mm); avoid strong growth-retarding doses and verify boron/sulfur supply.`)
  }
  else {
    recommendations.push(input.epicotylLengthCm >= 1.5
      ? `Pre-winter rosette meets target (${input.leafCount} leaves, ${input.rootCollarDiameterMm} mm collar), but the epicotyl (${input.epicotylLengthCm} cm) is nearing 2 cm; a growth regulator pass now keeps the growing point low.`
      : `Pre-winter rosette meets target (${input.leafCount} leaves, ${input.rootCollarDiameterMm} mm collar, ${input.epicotylLengthCm} cm epicotyl).`)
  }

  // German LWK threshold: >= 50 Psylliodes chrysocephala per yellow water pan in 3 weeks
  const fleaBeetleThresholdExceeded = input.fleaBeetlesPerYellowPan3Weeks >= 50
  if (fleaBeetleThresholdExceeded) {
    recommendations.push(`Cabbage stem flea beetle count (${input.fleaBeetlesPerYellowPan3Weeks}/pan in 3 weeks) exceeds >= 50 threshold; inspect petioles for larval entry and check pyrethroid resistance status.`)
  }

  const phomaActionRequired = input.phomaLeafSpotIncidencePct >= 10
  // A regulator is advised for an overgrown stand, or a developed one that is elongating or needs a Phoma pass;
  // never for an underdeveloped rosette, which the advice tells to spare growth-retarding doses.
  const growthRegulatorRecommended = winterHardiness === 'overgrown_winterkill_risk'
    || (winterHardiness === 'optimal' && (input.epicotylLengthCm >= 1.5 || phomaActionRequired))
  if (phomaActionRequired) {
    recommendations.push(
      winterHardiness === 'underdeveloped'
        ? `Phoma lingam leaf-spot incidence ${input.phomaLeafSpotIncidencePct}% >= 10% on underdeveloped stand: choose a non-growth-retarding fungicide (e.g. prothioconazole) to protect rosette growth.`
        : `Phoma lingam leaf-spot incidence ${input.phomaLeafSpotIncidencePct}% >= 10% threshold; schedule autumn triazole fungicide/regulator pass.`,
    )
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
