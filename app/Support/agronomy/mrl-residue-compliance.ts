import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU Maximum Residue Level (Reg. (EC) 396/2005), EU General Food Law Rapid
 * Withdrawal & Traceability (Reg. (EC) 178/2002 Art. 18-19), Hygiene of Foodstuffs
 * (Reg. (EC) 852/2004 Annex I), and Baby-Food Ceiling (Reg. (EU) 2016/127 / Dir. 2006/125/EC).
 */

export interface MrlResidueInput {
  lotCode: string
  cropName: string
  activeSubstance: string
  /** Measured laboratory residue concentration (mg/kg). */
  measuredResidueMgPerKg: number
  /** Statutory EU MRL for this substance + commodity (mg/kg; defaults to 0.01 LOQ if unauthorised). */
  statutoryEuMrlMgPerKg: number
  substanceAuthorisedForCrop: boolean
  /** True when lot is destined for infant/baby food (strict 0.01 mg/kg ceiling). */
  infantOrBabyFoodContract: boolean
  /** Acute Reference Dose (ARfD) utilization percentage (e.g. 45 = 45% ARfD; > 100% triggers Art. 19 RASFF). */
  arfdUtilizationPct?: number
  /** Reg. (EC) 178/2002 Art. 18 one-step-back & one-step-forward traceability verified. */
  oneStepBackForwardTraceabilityVerified: boolean
  /** ISO/IEC 17025 accredited lab report reference. */
  accreditedLabReportRef?: string
}

export interface MrlResidueVerdict {
  standard: 'EU-396-2005-178-2002-MRL-Residue-v1'
  marketReleasePermitted: boolean
  /** null while the acute reference dose is not known: then the acute risk was not assessed. */
  rasffNotificationArt19Required: boolean | null
  effectiveCeilingMgPerKg: number
  mrlUtilizationPct: number
  violations: string[]
  warnings: string[]
  notAssessed: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateMrlResidueCompliance(input: MrlResidueInput): MrlResidueVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Regulation (EC) 396/2005 Art. 18 (EU Maximum Residue Levels & 0.01 mg/kg Default LOQ)',
    'Regulation (EC) 178/2002 Art. 18 (Traceability) & Art. 19 (Mandatory Food Withdrawal / RASFF Notification)',
    'Regulation (EU) 2016/127 & Directive 2006/125/EC (0.01 mg/kg Baby-Food Residue Ceiling)',
    'SANTE/11312/2021 (50% Analytical Measurement Uncertainty Margin)',
  ]

  const defaultLoq = 0.01
  const baseMrl = input.substanceAuthorisedForCrop ? input.statutoryEuMrlMgPerKg : Math.min(input.statutoryEuMrlMgPerKg, defaultLoq)
  const effectiveCeilingMgPerKg = input.infantOrBabyFoodContract ? Math.min(baseMrl, 0.01) : baseMrl
  const mrlUtilizationPct = effectiveCeilingMgPerKg > 0
    ? Number(((input.measuredResidueMgPerKg / effectiveCeilingMgPerKg) * 100).toFixed(1))
    : 999

  const notAssessed: string[] = []
  // No residue, no acute dose. Anything above that needs the share of the ARfD to be judged.
  let rasffNotificationArt19Required: boolean | null = input.arfdUtilizationPct === undefined && input.measuredResidueMgPerKg > 0 ? null : false
  if (rasffNotificationArt19Required === null)
    notAssessed.push('Acute risk and the Art. 19 withdrawal duty: arfdUtilizationPct was not given.')

  if (!input.substanceAuthorisedForCrop && input.measuredResidueMgPerKg > defaultLoq) {
    violations.push(`Reg. (EC) 396/2005 Art. 18(1)(b): unauthorised substance "${input.activeSubstance}" detected at ${input.measuredResidueMgPerKg} mg/kg (> 0.01 mg/kg default LOQ); lot blocked from market (Verkehrsverbot).`)
  }
  if (input.measuredResidueMgPerKg > effectiveCeilingMgPerKg) {
    violations.push(`Reg. (EC) 396/2005: measured residue (${input.measuredResidueMgPerKg} mg/kg) exceeds ${input.infantOrBabyFoodContract ? 'baby-food' : 'EU MRL'} limit (${effectiveCeilingMgPerKg} mg/kg); quarantine lot immediately.`)
  }
  else if (mrlUtilizationPct >= 80) {
    warnings.push(`Residue is at ${mrlUtilizationPct}% of MRL (${input.measuredResidueMgPerKg} vs ${effectiveCeilingMgPerKg} mg/kg): review PHI interval and re-test before retail delivery.`)
  }

  if (input.arfdUtilizationPct !== undefined && input.arfdUtilizationPct > 100) {
    rasffNotificationArt19Required = true
    violations.push(`Reg. (EC) 178/2002 Art. 19: Acute Reference Dose (ARfD) exceeded (${input.arfdUtilizationPct}% > 100%); immediate withdrawal and competent food-authority / RASFF notification mandatory.`)
  }
  if (!input.oneStepBackForwardTraceabilityVerified) {
    violations.push('Reg. (EC) 178/2002 Art. 18: one-step-back and one-step-forward lot traceability records must be verified before placing produce on the market.')
  }
  if (!String(input.accreditedLabReportRef ?? '').trim()) {
    warnings.push('Attach ISO/IEC 17025 accredited laboratory report reference for QS / retail audit readiness.')
  }

  const core = {
    standard: 'EU-396-2005-178-2002-MRL-Residue-v1' as const,
    lotCode: input.lotCode.trim().slice(0, 80),
    cropName: input.cropName.trim().slice(0, 80),
    activeSubstance: input.activeSubstance.trim().slice(0, 80),
    marketReleasePermitted: violations.length === 0,
    rasffNotificationArt19Required,
    effectiveCeilingMgPerKg,
    mrlUtilizationPct,
    violations,
    warnings,
    notAssessed,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
