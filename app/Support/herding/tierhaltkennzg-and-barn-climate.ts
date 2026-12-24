import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German Animal Husbandry Labelling Act (TierHaltKennzG Tiers 1-5: Stall,
 * Stall+Platz, Frischluftstall, Auslauf/Weide, Bio) & TierSchNutztV Barn Air
 * Quality, Daylight, Noise, and Mechanical-Ventilation Failover Audit.
 */

export const TIERHALTKENNZG_TIERS = ['1_stall', '2_stall_plus_platz', '3_frischluftstall', '4_auslauf_weide', '5_bio'] as const
export type TierHaltKennzGTier = typeof TIERHALTKENNZG_TIERS[number]

export interface TierHaltKennzGInput {
  barnName: string
  declaredTier: TierHaltKennzGTier
  /** State veterinary authority registration number under TierHaltKennzG §11. */
  authorityRegistrationKennnummer?: string
  /** Extra usable floor space above statutory TierSchNutztV minimum (%). */
  extraSpacePercentAboveMinimum: number
  structuredRoughageAndFunctionalAreasProvided: boolean
  outdoorClimateContactVerified: boolean
  permanentOutdoorRunOrPastureVerified: boolean
  euOrganicCertified: boolean
  /** TierSchNutztV barn air-quality & physical environment readings. */
  ammoniaPpm: number
  co2Ppm: number
  h2sPpm: number
  daylightLux: number
  daylightHoursPerDay: number
  continuousNoiseDbA: number
  mechanicallyVentilated: boolean
  backupGeneratorAndAlarmTestedWithin30Days?: boolean
}

export interface TierHaltKennzGVerdict {
  standard: 'DE-TierHaltKennzG-TierSchNutztV-Climate-v1'
  compliant: boolean
  verifiedTierEligible: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateTierHaltKennzGAndBarnClimate(input: TierHaltKennzGInput): TierHaltKennzGVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German TierHaltKennzG §§ 4-11 (Mandatory 5-Tier Animal Husbandry Labelling & Authority Registration)',
    'German TierSchNutztV §§ 3(4), 14, 22, 26 (Barn NH3 <= 20 ppm, CO2 <= 3000 ppm, H2S <= 5 ppm, >= 80 lux / 8 h Daylight, <= 85 dB(A))',
  ]

  if (!String(input.authorityRegistrationKennnummer ?? '').trim()) {
    violations.push('TierHaltKennzG §11: mandatory registration of housing facilities with the competent state authority (Kennnummer) is missing.')
  }

  let tierValid = true
  if (input.declaredTier === '2_stall_plus_platz') {
    if (input.extraSpacePercentAboveMinimum < 12.5 || !input.structuredRoughageAndFunctionalAreasProvided) {
      tierValid = false
      violations.push('TierHaltKennzG Level 2 (Stall+Platz): requires >= 12.5% additional floor space above TierSchNutztV minimum plus structured roughage/functional areas.')
    }
  }
  else if (input.declaredTier === '3_frischluftstall') {
    if (!input.outdoorClimateContactVerified || input.extraSpacePercentAboveMinimum < 12.5) {
      tierValid = false
      violations.push('TierHaltKennzG Level 3 (Frischluftstall): requires continuous outdoor-climate contact (open front/side) and expanded floor space.')
    }
  }
  else if (input.declaredTier === '4_auslauf_weide') {
    if (!input.permanentOutdoorRunOrPastureVerified) {
      tierValid = false
      violations.push('TierHaltKennzG Level 4 (Auslauf/Weide): requires verified permanent outdoor run or pasture access.')
    }
  }
  else if (input.declaredTier === '5_bio') {
    if (!input.euOrganicCertified || !input.permanentOutdoorRunOrPastureVerified) {
      tierValid = false
      violations.push('TierHaltKennzG Level 5 (Bio): requires valid EU Organic (Reg. (EU) 2018/848) certification and outdoor access.')
    }
  }

  if (input.ammoniaPpm > 20)
    violations.push(`TierSchNutztV §26(3): barn ammonia (${input.ammoniaPpm} ppm) exceeds the 20 ppm statutory ceiling.`)
  if (input.co2Ppm > 3000)
    violations.push(`TierSchNutztV §26(3): barn CO2 (${input.co2Ppm} ppm) exceeds the 3000 ppm statutory ceiling.`)
  if (input.h2sPpm > 5)
    violations.push(`TierSchNutztV §26(3): barn hydrogen sulfide H2S (${input.h2sPpm} ppm) exceeds the 5 ppm statutory ceiling.`)
  if (input.daylightLux < 80 || input.daylightHoursPerDay < 8)
    violations.push(`TierSchNutztV §26(2)/§8: barn lighting (${input.daylightLux} lux for ${input.daylightHoursPerDay} h/d) is below the 80 lux / 8 h/day statutory requirement.`)
  if (input.continuousNoiseDbA > 85)
    violations.push(`TierSchNutztV §26(4): continuous barn noise (${input.continuousNoiseDbA} dB(A)) exceeds the 85 dB(A) statutory ceiling.`)
  if (input.mechanicallyVentilated && input.backupGeneratorAndAlarmTestedWithin30Days !== true)
    violations.push('TierSchNutztV §3(4): mechanically ventilated barns require an automatic alarm and emergency backup power tested regularly (<= 30 days).')

  const core = {
    standard: 'DE-TierHaltKennzG-TierSchNutztV-Climate-v1' as const,
    barnName: input.barnName.trim().slice(0, 120),
    declaredTier: input.declaredTier,
    compliant: violations.length === 0,
    verifiedTierEligible: tierValid,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
