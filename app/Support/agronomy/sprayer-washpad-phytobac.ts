/**
 * Farm Sprayer Wash-Pad (Phytobac / Biobed) Sizing, Substrate Moisture &
 * German WHG / PflSchG Zero-Discharge Water-Protection Auditor.
 */

export interface SprayerWashpadInput {
  facilityName: string
  annualRinsateLiters: number
  substrateVolumeM3: number
  substrateMoisturePct: number
  hasRainRoofCover: boolean
  stormDrainIsolated: boolean
  inFieldTripleRinsePerformed: boolean
}

export interface SprayerWashpadResult {
  facilityName: string
  whgCompliant: boolean
  requiredSubstrateVolumeM3: number
  substrateAdequate: boolean
  moistureOptimal: boolean
  violations: string[]
  recommendations: string[]
}

export function evaluateSprayerWashpadPhytobac(input: SprayerWashpadInput): SprayerWashpadResult {
  const violations: string[] = []
  const recommendations: string[] = []

  // Standard Phytobac / Biobed sizing: ~1 m^3 soil/straw biomix degrades ~1,000 L/yr of dilute rinsate
  const requiredSubstrateVolumeM3 = Number(Math.max(1.0, input.annualRinsateLiters / 1000).toFixed(2))
  const substrateAdequate = input.substrateVolumeM3 >= requiredSubstrateVolumeM3
  // Optimal microbial pesticide degradation moisture: 25-35% volumetric
  const moistureOptimal = input.substrateMoisturePct >= 25 && input.substrateMoisturePct <= 35

  if (!input.stormDrainIsolated) {
    violations.push('Sprayer filling/washing pad is not isolated from storm drains; violates German WHG / PflSchG point-source water protection.')
    recommendations.push('Install impermeable concrete apron with shut-off valve routing all wash water to sealed retention tank or Phytobac.')
  }
  if (!input.hasRainRoofCover) {
    violations.push('Uncovered Phytobac/biobed dilutes evaporation capacity with rainwater and risks overflow.')
    recommendations.push('Add a transparent UV-permeable roof canopy over the evaporation bed to maximize microbial degradation.')
  }
  if (!substrateAdequate) {
    violations.push(`Biobed substrate ${input.substrateVolumeM3} m^3 is under-sized for ${input.annualRinsateLiters} L/yr rinsate (need >= ${requiredSubstrateVolumeM3} m^3).`)
    recommendations.push(`Expand substrate volume to >= ${requiredSubstrateVolumeM3} m^3 (70% topsoil + 30% chopped straw) or increase in-field technical rinsing.`)
  }
  if (!moistureOptimal) {
    recommendations.push(`Substrate moisture ${input.substrateMoisturePct}% outside optimal 25-35% microbial activity range; adjust pump dosing cycle.`)
  }
  if (!input.inFieldTripleRinsePerformed) {
    recommendations.push('Perform continuous 1:10 in-field tank and boom rinsing over the treated parcel to cut yard rinsate load by > 90%.')
  }
  if (violations.length === 0) {
    recommendations.push(`Wash-pad complies with WHG zero-discharge rules (${input.substrateVolumeM3} m^3 substrate for ${input.annualRinsateLiters} L/yr).`)
  }

  return {
    facilityName: input.facilityName,
    whgCompliant: violations.length === 0,
    requiredSubstrateVolumeM3,
    substrateAdequate,
    moistureOptimal,
    violations,
    recommendations,
  }
}
