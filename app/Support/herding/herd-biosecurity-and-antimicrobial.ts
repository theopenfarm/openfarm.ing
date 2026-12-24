import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German TAMG §§ 54-58 Antimicrobial Therapy Frequency (Therapiehäufigkeit)
 * Benchmarking, EU Reserve-Antimicrobial Ban (Reg. (EU) 2022/1255, Reg. 2019/6),
 * TÄHAV §12c Mandatory Antibiogram, and SchwHaltHygV / GeflPestSchV Biosecurity Gate.
 */

export interface BiosecurityAntimicrobialInput {
  speciesGroup: 'fattening_pigs' | 'piglets' | 'beef_cattle' | 'dairy_calves' | 'broilers' | 'turkeys'
  /** Holding 6-month antimicrobial therapy frequency (Therapiehäufigkeit). */
  holdingTherapyFrequency: number
  /** National BVL Kennzahl 1 (50th percentile) and Kennzahl 2 (75th percentile). */
  nationalKennzahl1Median: number
  nationalKennzahl2Quartile3: number
  veterinaryActionPlanSubmitted?: boolean
  /** Reg. (EU) 2022/1255 human-only reserve antimicrobials (carbapenems, glycopeptides, etc.). */
  humanReserveAntimicrobialUsed: boolean
  /** Critically important 3rd/4th-gen cephalosporin or fluoroquinolone used (requires TÄHAV §12c antibiogram). */
  hpCiaCephalosporinOrFluoroquinoloneUsed: boolean
  tahavAntibiogramOnFile?: boolean
  /** Reg. (EU) 2019/6 Art. 107(3): routine prophylactic group antimicrobial administration. */
  routineProphylacticGroupUsePlanned: boolean
  /** SchwHaltHygV / GeflPestSchV biosecurity posture. */
  perimeterFenceAndHygieneLockVerified: boolean
  newStockQuarantinePen21DaysVerified: boolean
  renderingPickupOutsideCleanZone: boolean
  pestControlLogCurrent: boolean
}

export interface BiosecurityAntimicrobialVerdict {
  standard: 'DE-TAMG-58-TAHAV-12c-EU-2019-6-SchwHaltHygV-v1'
  compliant: boolean
  tamgBenchmarkBand: 'below_median' | 'above_kennzahl1_vet_review' | 'above_kennzahl2_mandatory_action_plan'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateBiosecurityAndAntimicrobial(input: BiosecurityAntimicrobialInput): BiosecurityAntimicrobialVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German TAMG §§ 54-58 (Antimicrobial Therapy Frequency Benchmarking, Kennzahl 1 & 2, Action Plan)',
    'Regulation (EU) 2019/6 Art. 37(5), 107(3) & Reg. (EU) 2022/1255 (Human Reserve Antimicrobial & Prophylaxis Bans)',
    'German TÄHAV §12c (Mandatory Antibiogram for 3rd/4th-Gen Cephalosporins & Fluoroquinolones)',
    'German SchwHaltHygV & GeflPestSchV (Hygiene Lock, 21-Day Quarantine & Clean-Zone Rendering)',
  ]

  let tamgBenchmarkBand: BiosecurityAntimicrobialVerdict['tamgBenchmarkBand'] = 'below_median'
  if (input.holdingTherapyFrequency > input.nationalKennzahl2Quartile3) {
    tamgBenchmarkBand = 'above_kennzahl2_mandatory_action_plan'
    if (input.veterinaryActionPlanSubmitted !== true) {
      violations.push(`TAMG §58(2): therapy frequency (${input.holdingTherapyFrequency}) exceeds BVL Kennzahl 2 (${input.nationalKennzahl2Quartile3}); a written veterinary reduction action plan (Maßnahmenplan) must be submitted to the authority within 4 months.`)
    }
    else {
      warnings.push('Holding is above TAMG Kennzahl 2 with an active reduction action plan; verify milestone reductions before next semi-annual reporting period.')
    }
  }
  else if (input.holdingTherapyFrequency > input.nationalKennzahl1Median) {
    tamgBenchmarkBand = 'above_kennzahl1_vet_review'
    warnings.push(`TAMG §58(1): therapy frequency (${input.holdingTherapyFrequency}) exceeds BVL Kennzahl 1 (${input.nationalKennzahl1Median}); conduct documented cause-review with herd veterinarian.`)
  }

  if (input.humanReserveAntimicrobialUsed) {
    violations.push('Reg. (EU) 2022/1255 & Reg. (EU) 2019/6 Art. 37(5): antimicrobials reserved exclusively for human medicine are strictly prohibited in food-producing animals.')
  }
  if (input.hpCiaCephalosporinOrFluoroquinoloneUsed && input.tahavAntibiogramOnFile !== true) {
    violations.push('German TÄHAV §12c: administration of 3rd/4th-generation cephalosporins or fluoroquinolones requires a documented laboratory antibiogram proving no alternative exists.')
  }
  if (input.routineProphylacticGroupUsePlanned) {
    violations.push('Reg. (EU) 2019/6 Art. 107(3): routine prophylactic antimicrobial administration to animal groups is strictly prohibited across the EU.')
  }

  if (!input.perimeterFenceAndHygieneLockVerified)
    violations.push('SchwHaltHygV / GeflPestSchV: perimeter fencing and functional hygiene lock (boot/clothing change + disinfection) are mandatory.')
  if (!input.newStockQuarantinePen21DaysVerified)
    violations.push('SchwHaltHygV: incoming livestock must undergo >= 21-day quarantine isolation before integration into the main herd.')
  if (!input.renderingPickupOutsideCleanZone)
    violations.push('SchwHaltHygV / TierNebV: dead-stock rendering pickup must occur outside the clean barn perimeter without vehicle entry.')
  if (!input.pestControlLogCurrent)
    violations.push('SchwHaltHygV: current rodent and vector pest-control documentation must be maintained on site.')

  const core = {
    standard: 'DE-TAMG-58-TAHAV-12c-EU-2019-6-SchwHaltHygV-v1' as const,
    speciesGroup: input.speciesGroup,
    compliant: violations.length === 0,
    tamgBenchmarkBand,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
