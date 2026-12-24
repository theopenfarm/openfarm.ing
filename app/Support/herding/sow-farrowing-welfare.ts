import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German TierSchNutztV §§ 24, 28, 30 & EU Directive 2008/120/EC Sow Farrowing,
 * Mating-Center Group Housing, Weaning Age & Non-Routine Tail-Docking Gate.
 */

export interface SowFarrowingWelfareInput {
  /** Free-farrowing pen total floor area (m^2; TierSchNutztV §30(2a) requires >= 6.5 m^2 for new/converted pens). */
  farrowingPenAreaM2: number
  /** Maximum days sow is confined in farrowing crate (Ferkelschutzkorb) around farrowing (TierSchNutztV §30(2a) <= 5 days). */
  farrowingCrateConfinementDays: number
  /** Mating-center (Deckzentrum) area per sow in group housing (TierSchNutztV §30(2) >= 5.0 m^2/sow; individual gestation crates abolished). */
  matingCenterGroupAreaM2PerSow: number
  matingCenterIndividualCrateUsed: boolean
  /** Piglet weaning age in days (TierSchNutztV §28(2): >= 28 days, or >= 21 days only in dedicated disinfected piglet rearing units). */
  pigletWeaningAgeDays: number
  dedicatedDisinfectedRearingUnit?: boolean
  /** True when tail-docking is performed on piglets (strictly banned as routine under Dir. 2008/120/EC & TierSchG §6). */
  tailDockingPerformed: boolean
  /** Signed Tierhaltererklärung proving tail-biting occurred despite documented risk-factor remediation + vet review within 12 months. */
  tailDockingNecessityDeclarationCurrent?: boolean
  tailBitingRiskFactorsRemediated?: boolean
  /** Manipulable nest-building material (straw/jute) provided in the week before farrowing (Dir. 2008/120/EC). */
  nestBuildingMaterialProvided: boolean
}

export interface SowFarrowingWelfareVerdict {
  standard: 'DE-TierSchNutztV-30-EU-2008-120-Sow-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateSowFarrowingWelfare(input: SowFarrowingWelfareInput): SowFarrowingWelfareVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'TierSchNutztV §§ 24, 28, 30 (2021 Sow-Housing Reform: 5-Day Crate Cap, 6.5 m^2 Farrowing Pen, 5.0 m^2 Mating Group)',
    'EU Council Directive 2008/120/EC Annex I (Nest-Building Material & Prohibition of Routine Tail-Docking)',
    'TierSchG §6 (Prohibition of Amputation Without Documented Individual Indispensability)',
  ]

  if (input.farrowingPenAreaM2 < 6.5) {
    violations.push(`TierSchNutztV §30(2a): free-farrowing pen area (${input.farrowingPenAreaM2} m^2) is below the 6.5 m^2 statutory minimum.`)
  }
  if (input.farrowingCrateConfinementDays > 5) {
    violations.push(`TierSchNutztV §30(2a): sow confinement in a farrowing crate (${input.farrowingCrateConfinementDays} days) exceeds the 5-day statutory maximum.`)
  }
  if (input.matingCenterIndividualCrateUsed) {
    violations.push('TierSchNutztV §30(2): permanent individual gestation/mating crates (Kastenstände im Deckzentrum) are abolished; house sows in groups.')
  }
  if (input.matingCenterGroupAreaM2PerSow < 5.0) {
    violations.push(`TierSchNutztV §30(2): mating-center group floor area (${input.matingCenterGroupAreaM2PerSow} m^2/sow) is below the 5.0 m^2/sow statutory minimum.`)
  }

  const minWeaningDays = input.dedicatedDisinfectedRearingUnit ? 21 : 28
  if (input.pigletWeaningAgeDays < minWeaningDays) {
    violations.push(`TierSchNutztV §28(2) / Dir. 2008/120/EC: piglet weaning age (${input.pigletWeaningAgeDays} days) is below the ${minWeaningDays}-day statutory minimum.`)
  }

  if (!input.nestBuildingMaterialProvided) {
    violations.push('EU Dir. 2008/120/EC Annex I Ch. II: sows and gilts must receive manipulable nest-building material (straw/jute) in the week before farrowing.')
  }

  if (input.tailDockingPerformed) {
    if (input.tailDockingNecessityDeclarationCurrent !== true || input.tailBitingRiskFactorsRemediated !== true) {
      violations.push('EU Dir. 2008/120/EC & TierSchG §6: routine tail-docking is prohibited; requires a current annual Tierhaltererklärung and documented remediation of climate, space, feed, water, and enrichment risk factors.')
    }
    else {
      warnings.push('Non-routine tail-docking permitted only while maintaining documented tail-intact control groups and annual veterinary risk reassessment.')
    }
  }

  const core = {
    standard: 'DE-TierSchNutztV-30-EU-2008-120-Sow-v1' as const,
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
