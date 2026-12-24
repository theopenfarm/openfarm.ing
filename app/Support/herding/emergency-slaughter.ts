import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * On-Farm Emergency Slaughter, Non-Ambulatory ("Downer") Live-Transport Ban &
 * Humane Euthanasia Compliance Gate under:
 * - EU Council Regulation (EC) No 1099/2009 (Protection of Animals at Killing)
 * - EU Council Regulation (EC) No 1/2005 Annex I Ch. I (Non-Ambulatory Transport Ban)
 * - EU Regulation (EC) No 853/2004 Annex III Sec. I Ch. VI (Emergency Slaughter <= 2 h)
 * - German Tierschutzgesetz (TierSchG §§ 4, 4a) & TierSchlV
 */

export const KILLING_PROCEDURES = ['live_transport_attempt', 'on_farm_emergency_slaughter_food_chain', 'on_farm_humane_euthanasia'] as const
export type KillingProcedure = typeof KILLING_PROCEDURES[number]

export interface EmergencySlaughterInput {
  species: 'cattle' | 'pigs' | 'sheep' | 'goats' | 'horses'
  procedure: KillingProcedure
  /** True when the animal cannot stand or walk unassisted (non-ambulatory "downer"). */
  animalNonAmbulatoryOrSeverelyInjured: boolean
  /** Reg. (EC) 1099/2009 Art. 7 & TierSchG §4: handler holds valid Sachkundenachweis Schlachten/Töten or is a licensed vet. */
  operatorSlaughterSachkundeOrVetVerified: boolean
  /** Primary stunning device tested and matched to species/weight (TierSchG §4a). */
  effectiveStunningVerified: boolean
  /** Reg. (EC) 1099/2009 Annex III: backup stunning device immediately within reach. */
  backupStunnerImmediatelyAvailable: boolean
  /** Absence of corneal reflex and rhythmic breathing verified prior to bleeding/hoisting. */
  unconsciousnessVerifiedBeforeBleeding: boolean
  /** For food-chain emergency slaughter only (Reg. 853/2004): ante-mortem vet certificate issued. */
  anteMortemVetCertificateIssued?: boolean
  /** For food-chain emergency slaughter only: TAMG veterinary meat withdrawal period cleared. */
  tamgMeatWithdrawalCleared?: boolean
  /** For food-chain emergency slaughter only: projected transit hours from on-farm bleeding to slaughterhouse (max 2.0 h). */
  hoursToSlaughterhouse?: number
  carcassRefrigeratedInTransit?: boolean
}

export interface EmergencySlaughterVerdict {
  standard: 'EU-1099-2009-TierSchG-4a-Emergency-v1'
  compliant: boolean
  foodChainEligible: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateEmergencySlaughterCompliance(input: EmergencySlaughterInput): EmergencySlaughterVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Council Regulation (EC) No 1099/2009 (Art. 7 Competence & Annex III Stunning)',
    'Council Regulation (EC) No 1/2005 Annex I Ch. I (Non-Ambulatory Animal Transport Ban)',
    'Regulation (EC) No 853/2004 Annex III Sec. I Ch. VI (On-Farm Emergency Slaughter)',
    'German TierSchG §§ 4, 4a & TierSchlV',
  ]

  if (input.procedure === 'live_transport_attempt') {
    if (input.animalNonAmbulatoryOrSeverelyInjured) {
      violations.push('EU Reg. 1/2005 Annex I Ch. I & TierSchG §17: transporting a non-ambulatory ("downer") or severely injured animal alive is strictly prohibited; treat on farm, perform approved on-farm emergency slaughter, or humanely euthanize immediately.')
    }
    const core = {
      standard: 'EU-1099-2009-TierSchG-4a-Emergency-v1' as const,
      procedure: input.procedure,
      compliant: violations.length === 0,
      foodChainEligible: false,
      violations,
      warnings,
      legalReferences,
    }
    return { ...core, certificateSha256: sha256Hex(canonicalJson(core)) }
  }

  // On-farm emergency slaughter or humane euthanasia
  if (!input.operatorSlaughterSachkundeOrVetVerified) {
    violations.push('Reg. (EC) 1099/2009 Art. 7 / TierSchG §4(1a): only a veterinarian or holder of a valid Sachkundenachweis Schlachten/Töten may stun or kill the animal.')
  }
  if (!input.effectiveStunningVerified) {
    violations.push('TierSchG §4a(1) / Reg. (EC) 1099/2009 Art. 4: effective pre-slaughter stunning is mandatory.')
  }
  if (!input.backupStunnerImmediatelyAvailable) {
    violations.push('Reg. (EC) 1099/2009 Annex III 1.2: a tested backup stunning device must be immediately available on site before starting.')
  }
  if (!input.unconsciousnessVerifiedBeforeBleeding) {
    violations.push('Reg. (EC) 1099/2009 Art. 5 / TierSchlV: confirm total unconsciousness (no corneal reflex, no rhythmic breathing) before bleeding or hoisting.')
  }

  let foodChainEligible = false
  if (input.procedure === 'on_farm_emergency_slaughter_food_chain') {
    if (input.anteMortemVetCertificateIssued !== true) {
      violations.push('Reg. (EC) 853/2004 Annex III Sec. I Ch. VI: food-chain emergency slaughter requires an ante-mortem veterinary inspection certificate confirming an otherwise healthy accident-injured animal.')
    }
    if (input.tamgMeatWithdrawalCleared !== true) {
      violations.push('TAMG / Reg. (EU) 2019/6: active veterinary meat withdrawal period bars the carcass from entering the food chain.')
    }
    if (typeof input.hoursToSlaughterhouse !== 'number' || !Number.isFinite(input.hoursToSlaughterhouse) || input.hoursToSlaughterhouse > 2.0) {
      violations.push(`Reg. (EC) 853/2004 Annex III Sec. I Ch. VI: carcass must reach the slaughterhouse within 2.0 hours of on-farm slaughter (planned: ${input.hoursToSlaughterhouse ?? 'unknown'} h) unless actively refrigerated under veterinary approval.`)
    }
    else if (input.hoursToSlaughterhouse > 1.0 && input.carcassRefrigeratedInTransit !== true) {
      warnings.push('Transit exceeds 1 hour: verify ambient temperature and active carcass refrigeration during transport to the slaughterhouse.')
    }
    foodChainEligible = violations.length === 0
  }

  const core = {
    standard: 'EU-1099-2009-TierSchG-4a-Emergency-v1' as const,
    procedure: input.procedure,
    compliant: violations.length === 0,
    foodChainEligible,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
