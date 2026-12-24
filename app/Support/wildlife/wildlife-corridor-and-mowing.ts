import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German BNatSchG §§ 39, 44, BJagdG §1 & TierSchG §§ 1, 17 Wildlife-Safe Mowing,
 * Amphibian/Insect Cutting-Height, Night-Mowing Lockout & Refuge-Strip Gate.
 */

export interface WildlifeMowingCorridorInput {
  parcelName: string
  mowingPattern: 'inside_out_or_strip' | 'outside_in_spiral'
  /** Cutter bar height above ground (cm; >= 8 cm recommended, >= 10 cm in amphibian/biodiversity meadows). */
  cuttingHeightCm: number
  conditionerOrMulcherActive: boolean
  isHighBiodiversityOrWetMeadow: boolean
  /** Night mowing (between sunset and sunrise) traps blinded wildlife and increases fawn/hare mortality. */
  isNightMowing: boolean
  /** Percentage of meadow left as temporary unmown refuge strip (Altgrasstreifen >= 10% best practice). */
  unmownRefugeStripPct: number
  /** True when parcel is maize/rapeseed in a wild-boar / ASF (ASP) hunting coordination zone. */
  inWildBoarOrAsfHuntingZone: boolean
  huntingTenantNotifiedBeforeHarvest?: boolean
}

export interface WildlifeMowingCorridorVerdict {
  standard: 'DE-BNatSchG-39-44-TierSchG-Mowing-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateWildlifeMowingCorridor(input: WildlifeMowingCorridorInput): WildlifeMowingCorridorVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German TierSchG §§ 1, 17 & BJagdG §1 (Avoidance of Preventable Wildlife Mortality During Mowing)',
    'German BNatSchG §§ 39, 44 (Protection of Amphibians, Ground-Nesters & Meadow Arthropods)',
    'German SchwPestV (Wild-Boar / ASF Harvest Coordination With Hunting Tenants)',
  ]

  if (input.mowingPattern === 'outside_in_spiral') {
    violations.push('TierSchG §1 / §17: outside-in spiral mowing traps deer fawns, hares, and ground birds in the shrinking center; mow inside-out or in strips toward adjacent cover.')
  }
  if (input.isNightMowing) {
    violations.push('TierSchG §1 & BNatSchG §39: night mowing blinds nocturnal wildlife and dramatically increases leveret/amphibian/fawn casualties; mow in daylight after thermal search.')
  }
  const minHeightCm = input.isHighBiodiversityOrWetMeadow ? 10 : 7
  if (input.cuttingHeightCm < minHeightCm) {
    violations.push(`BNatSchG §39 / §44: cutting height (${input.cuttingHeightCm} cm) is below the ${minHeightCm} cm wildlife-protection floor for ${input.isHighBiodiversityOrWetMeadow ? 'wet/biodiversity meadows' : 'standard grassland'}.`)
  }
  if (input.isHighBiodiversityOrWetMeadow && input.conditionerOrMulcherActive) {
    violations.push('BNatSchG §44: rotary conditioners/flail mulchers cause severe amphibian and insect mortality in wet/biodiversity meadows; use double-knife bar mower without conditioner.')
  }
  if (input.unmownRefugeStripPct < 10) {
    warnings.push(`Leave >= 10% temporary unmown refuge strip (Altgrasstreifen; declared: ${input.unmownRefugeStripPct}%) so meadow arthropods and small mammals can recolonise.`)
  }
  if (input.inWildBoarOrAsfHuntingZone && input.huntingTenantNotifiedBeforeHarvest !== true) {
    violations.push('BJagdG / SchwPestV: notify the local hunting tenant (Jagdpächter) before harvesting tall maize/rapeseed in wild-boar or ASF (ASP) zones.')
  }

  const core = {
    standard: 'DE-BNatSchG-39-44-TierSchG-Mowing-v1' as const,
    parcelName: input.parcelName.trim().slice(0, 120),
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
