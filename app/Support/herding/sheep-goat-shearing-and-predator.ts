import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German TierSchG §2, TierSchHuV (Livestock Guardian Dogs), ViehVerkV §34
 * (Ovine/Caprine Electronic Double ID & Stichtagsmeldung), and State Wolf-Protection
 * Baseline Fence Audit (Wolfsabweisender Grundschutz >= 90 cm / >= 4000 V).
 */

export interface SmallRuminantWelfareAuditInput {
  flockName: string
  /** Wooled sheep require annual shearing before summer heat (<= 12 months). */
  isWooledSheepBreed: boolean
  monthsSinceLastShearing?: number
  /** Percentage of flock showing moderate/severe footrot (Moderhinke) lameness. */
  footrotLamenessPercent: number
  hoofTreatmentPlanActive: boolean
  /** State wolf-protection baseline (Wolfsabweisender Grundschutz). */
  inWolfTerritory: boolean
  electricFenceHeightCm: number
  electricFenceVoltageV: number
  perimeterClosedWithNoGroundGapOver20cm: boolean
  /** Livestock Guardian Dogs (Herdenschutzhunde) under TierSchHuV & BGB §833. */
  guardianDogsDeployed: boolean
  guardianDogShelterWaterAndWarningSignsVerified?: boolean
  /** ViehVerkV §34: double ID by 9 months & annual Jan-1 HIT Stichtagsmeldung. */
  allAnimalsOver9MonthsDoubleTagged: boolean
  annualHitJan1StichtagsmeldungFiled: boolean
}

export interface SmallRuminantWelfareAuditVerdict {
  standard: 'DE-TierSchG-2-TierSchHuV-ViehVerkV-34-Wolf-v1'
  compliant: boolean
  wolfCompensationEligible: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateSmallRuminantWelfareAudit(input: SmallRuminantWelfareAuditInput): SmallRuminantWelfareAuditVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'German TierSchG §2 (Annual Sheep Shearing, Footrot / Moderhinke Treatment & Care Duty)',
    'German TierSchHuV & BGB §833 (Livestock Guardian Dog Welfare Shelter & Public Footpath Signage)',
    'State Wolfsabweisender Grundschutz (>= 90 cm / >= 4000 V Closed Electric Fence)',
    'German ViehVerkV §34 & Reg. (EU) 2016/429 (9-Month Electronic Double ID & Jan-1 HIT Stichtagsmeldung)',
  ]

  if (input.isWooledSheepBreed && (input.monthsSinceLastShearing ?? 99) > 12) {
    violations.push(`TierSchG §2: wooled sheep must be shorn at least once every 12 months before summer heat (recorded: ${input.monthsSinceLastShearing ?? 'unrecorded'} mo).`)
  }
  if (input.footrotLamenessPercent > 5 && !input.hoofTreatmentPlanActive) {
    violations.push(`TierSchG §2: flock footrot/lameness rate (${input.footrotLamenessPercent}% > 5%) requires an active veterinary hoof-trimming and footbath eradication plan.`)
  }

  let wolfCompensationEligible = true
  if (input.inWolfTerritory) {
    if (input.electricFenceHeightCm < 90 || input.electricFenceVoltageV < 4000 || !input.perimeterClosedWithNoGroundGapOver20cm) {
      wolfCompensationEligible = false
      violations.push(`Wolfsabweisender Grundschutz gap: wolf territory requires a closed >= 90 cm electric fence at >= 4000 V with no ground gap > 20 cm (measured: ${input.electricFenceHeightCm} cm, ${input.electricFenceVoltageV} V).`)
    }
  }

  if (input.guardianDogsDeployed && input.guardianDogShelterWaterAndWarningSignsVerified !== true) {
    violations.push('TierSchHuV & BGB §833: livestock guardian dogs require insulated dry shelter, daily water/feed, and clear warning signs at adjacent footpaths.')
  }
  if (!input.allAnimalsOver9MonthsDoubleTagged) {
    violations.push('ViehVerkV §34 / Reg. (EU) 2016/429: sheep and goats must carry official double identification (including electronic identifier) by 9 months of age or prior to leaving the holding.')
  }
  if (!input.annualHitJan1StichtagsmeldungFiled) {
    violations.push('ViehVerkV §26(3): annual 1 January herd-count Stichtagsmeldung to HIT-Datenbank (due by 15 January) is overdue.')
  }

  const core = {
    standard: 'DE-TierSchG-2-TierSchHuV-ViehVerkV-34-Wolf-v1' as const,
    flockName: input.flockName.trim().slice(0, 120),
    compliant: violations.length === 0,
    wolfCompensationEligible,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
