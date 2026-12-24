import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Integrated Pest Management (IPM / Integrierter Pflanzenschutz) 8-Principle Gate
 * (PflSchG §3(1), Directive 2009/128/EC Annex III), FRAC/IRAC/HRAC Resistance Rotation,
 * Operator PPE (BVL SF/SB/SS clauses & EN 15695 Cat. 4 cab), and Worker Re-Entry Notice.
 */

export interface IpmComplianceInput {
  parcelName: string
  targetPestOrWeed: string
  /** Principle 1: crop rotation / preventive cultural measures documented. */
  preventiveCulturalMeasuresDocumented: boolean
  /** Principle 2: field monitoring / trap / DSS forecast completed before spraying. */
  fieldMonitoringCompleted: boolean
  /** Principle 3: economic damage threshold (Schadschwelle) reached or exceeded. */
  economicDamageThresholdExceeded: boolean
  /** Principle 4: non-chemical (mechanical/biological) alternatives evaluated and documented as insufficient. */
  nonChemicalAlternativeEvaluated: boolean
  /** Principle 6: spot/band/reduced-rate application considered where effective. */
  doseMinimizedOrSpotTreated: boolean
  /** Principle 7: FRAC/IRAC/HRAC mode-of-action code being applied now (e.g. 'HRAC-2', 'FRAC-3'). */
  plannedMoaGroup: string
  /** Mode-of-action codes already applied on this parcel for the same target in the current season. */
  priorSeasonMoaGroups: string[]
  /** Operator PPE & cabin protection per BVL SB/SS/SF label clauses. */
  operatorPpeVerified: boolean
  /** Closed tractor cab meets EN 15695 Category 4 when required by label or airblast spraying. */
  cabCat4FilterRequired: boolean
  cabCat4FilterVerified?: boolean
  /** Worker re-entry signage / written notification posted for SF245-02 / SF275 / SF276 follow-up work. */
  reentryNoticePostedForWorkers: boolean
}

export interface IpmComplianceVerdict {
  standard: 'DE-PflSchG-3-EU-2009-128-IPM-v1'
  compliant: boolean
  resistanceRotationRisk: 'low' | 'high_consecutive_moa'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateIpmCompliance(input: IpmComplianceInput): IpmComplianceVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'PflSchG §3(1) (Gute fachliche Praxis & Integrierter Pflanzenschutz)',
    'EU Directive 2009/128/EC Annex III (8 Mandatory Principles of Integrated Pest Management)',
    'BVL Label Clauses SB/SS/SF & EN 15695 Category 4 Operator Cabin Filtration',
  ]

  if (!input.preventiveCulturalMeasuresDocumented)
    violations.push('Dir. 2009/128/EC Annex III Principle 1 / PflSchG §3: document preventive agronomic measures (crop rotation, resistant cultivar, hygiene).')
  if (!input.fieldMonitoringCompleted)
    violations.push('Dir. 2009/128/EC Annex III Principle 2: field scouting, trap count, or official warning-service monitoring is required before chemical intervention.')
  if (!input.economicDamageThresholdExceeded)
    violations.push('Dir. 2009/128/EC Annex III Principle 3 / PflSchG §3: chemical application without reaching the economic damage threshold (Schadschwelle) violates IPM.')
  if (!input.nonChemicalAlternativeEvaluated)
    violations.push('Dir. 2009/128/EC Annex III Principle 4: evaluate and document why mechanical, thermal, or biological control is insufficient before chemical spraying.')
  if (!input.doseMinimizedOrSpotTreated)
    warnings.push('Dir. 2009/128/EC Annex III Principle 6: consider precision spot-spraying or reduced-rate zone prescriptions to minimize active-substance load.')

  const planned = input.plannedMoaGroup.trim().toUpperCase()
  const prior = input.priorSeasonMoaGroups.map(m => m.trim().toUpperCase()).filter(Boolean)
  const consecutiveRepeat = Boolean(planned) && prior.length > 0 && prior[prior.length - 1] === planned
  const seasonCount = planned ? prior.filter(m => m === planned).length : 0
  const resistanceRotationRisk: IpmComplianceVerdict['resistanceRotationRisk'] = consecutiveRepeat || seasonCount >= 2
    ? 'high_consecutive_moa'
    : 'low'

  if (!planned) {
    violations.push('Dir. 2009/128/EC Annex III Principle 7: specify the FRAC/IRAC/HRAC mode-of-action group for resistance management.')
  }
  else if (consecutiveRepeat) {
    violations.push(`Dir. 2009/128/EC Annex III Principle 7: consecutive application of identical mode-of-action group "${planned}" on ${input.parcelName} violates anti-resistance rotation; rotate MoA.`)
  }
  else if (seasonCount >= 2) {
    warnings.push(`Mode-of-action group "${planned}" already applied ${seasonCount} times this season on ${input.parcelName}; switch mode of action to slow resistance.`)
  }

  if (!input.operatorPpeVerified) {
    violations.push('BVL SB/SS/SF clauses & GefStoffV: verify mandatory operator PPE (chemical-resistant gloves, protective suit, eye/face shield) before mixing and loading.')
  }
  if (input.cabCat4FilterRequired && input.cabCat4FilterVerified !== true) {
    violations.push('EN 15695 Category 4: required closed-cab vapour/aerosol filtration is not verified for this application.')
  }
  if (!input.reentryNoticePostedForWorkers) {
    violations.push('BVL SF245-02 / SF275 / SF276: worker re-entry period and protective-clothing instructions must be communicated before field entry.')
  }

  const core = {
    standard: 'DE-PflSchG-3-EU-2009-128-IPM-v1' as const,
    parcelName: input.parcelName.trim().slice(0, 120),
    targetPestOrWeed: input.targetPestOrWeed.trim().slice(0, 120),
    compliant: violations.length === 0,
    resistanceRotationRisk,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}
