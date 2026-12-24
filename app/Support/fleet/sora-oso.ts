import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA SORA 2.5 Operational Safety Objectives (OSO #01-#24), Ground/Air Risk
 * Mitigations (M1/M2/ERP), and Specific Category Operations Manual Readiness
 * Gate (Reg. (EU) 2019/947 Art. 11 & EASA AMC1 Art. 11).
 */

export const SORA_SAILS = ['I', 'II', 'III', 'IV', 'V', 'VI'] as const
export type SoraSail = typeof SORA_SAILS[number]

export const SORA_ROBUSTNESS_LEVELS = ['none', 'low', 'medium', 'high'] as const
export type SoraRobustness = typeof SORA_ROBUSTNESS_LEVELS[number]

const ROBUSTNESS_RANK: Record<SoraRobustness, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
}

export interface SoraOsoCheckInput {
  sail: SoraSail
  /** OSO #01: Ensure the operator is competent and/or proven. */
  oso01OperatorCompetence: SoraRobustness
  /** OSO #02: UAS manufactured by competent and/or proven entity. */
  oso02UasDesignAndManufacturing: SoraRobustness
  /** OSO #03: UAS maintained by competent and/or proven entity. */
  oso03MaintenanceProgram: SoraRobustness
  /** OSO #05: UAS designed considering system safety and reliability. */
  oso05SystemSafetyReliability: SoraRobustness
  /** OSO #06: C3 link performance appropriate for the operation. */
  oso06C3LinkPerformance: SoraRobustness
  /** OSO #08: Operational procedures (Operations Manual) defined, validated, and adhered to. */
  oso08OperationsManual: SoraRobustness
  /** OSO #09: Remote crew trained and current to handle abnormal situations. */
  oso09RemoteCrewTraining: SoraRobustness
  /** OSO #10/#12: Safe recovery from technical issue & automatic containment. */
  oso10SafeRecoveryContainment: SoraRobustness
  /** OSO #16: Multi-crew coordination (if applicable). */
  oso16MultiCrewCoordination: SoraRobustness
  /** OSO #18: Automatic protection of the flight envelope from human error. */
  oso18FlightEnvelopeProtection: SoraRobustness
  /** OSO #23: Environmental conditions defined, measurable, and adhered to. */
  oso23EnvironmentalConditions: SoraRobustness
  /** OSO #24: UAS designed and qualified for adverse environmental conditions. */
  oso24AdverseWeatherQualification: SoraRobustness
  /** Emergency Response Plan (ERP) robustness (required >= low for SAIL II+, medium for IV+). */
  erpRobustness: SoraRobustness
  /** True if operational volume is adjacent to populated areas or controlled airspace requiring enhanced containment. */
  adjacentPopulatedOrControlledAirspace: boolean
  independentFtsVerified: boolean
  operationsManualVersion: string
}

export interface SoraOsoGap {
  objective: string
  required: SoraRobustness
  actual: SoraRobustness
  detail: string
}

export interface SoraOsoVerdict {
  standard: 'EASA-SORA-2.5-OSO-v1'
  sail: SoraSail
  readyForAuthorisation: boolean
  enhancedContainmentRequired: boolean
  gaps: SoraOsoGap[]
  warnings: string[]
  legalReferences: string[]
  soraReadinessSha256: string
}

type OsoField = Exclude<keyof SoraOsoCheckInput, 'sail' | 'adjacentPopulatedOrControlledAirspace' | 'independentFtsVerified' | 'operationsManualVersion'>

/** Minimum robustness by SAIL I..VI following EASA AMC1 Art. 11 Table 6 (SORA 2.0/2.5). */
const OSO_MATRIX: Record<OsoField, readonly [SoraRobustness, SoraRobustness, SoraRobustness, SoraRobustness, SoraRobustness, SoraRobustness]> = {
  oso01OperatorCompetence: ['none', 'low', 'medium', 'high', 'high', 'high'],
  oso02UasDesignAndManufacturing: ['none', 'none', 'low', 'medium', 'high', 'high'],
  oso03MaintenanceProgram: ['low', 'low', 'medium', 'medium', 'high', 'high'],
  oso05SystemSafetyReliability: ['none', 'none', 'low', 'medium', 'high', 'high'],
  oso06C3LinkPerformance: ['none', 'low', 'low', 'medium', 'high', 'high'],
  oso08OperationsManual: ['low', 'medium', 'high', 'high', 'high', 'high'],
  oso09RemoteCrewTraining: ['low', 'low', 'medium', 'medium', 'high', 'high'],
  oso10SafeRecoveryContainment: ['low', 'low', 'medium', 'medium', 'high', 'high'],
  oso16MultiCrewCoordination: ['low', 'low', 'medium', 'medium', 'high', 'high'],
  oso18FlightEnvelopeProtection: ['none', 'low', 'low', 'medium', 'high', 'high'],
  oso23EnvironmentalConditions: ['low', 'low', 'medium', 'medium', 'high', 'high'],
  oso24AdverseWeatherQualification: ['none', 'none', 'medium', 'high', 'high', 'high'],
  erpRobustness: ['low', 'low', 'medium', 'medium', 'high', 'high'],
}

const OSO_LABELS: Record<OsoField, string> = {
  oso01OperatorCompetence: 'OSO #01 (Operator competence)',
  oso02UasDesignAndManufacturing: 'OSO #02 (UAS design & OEM integrity)',
  oso03MaintenanceProgram: 'OSO #03 (UAS maintenance programme)',
  oso05SystemSafetyReliability: 'OSO #05 (System safety & reliability)',
  oso06C3LinkPerformance: 'OSO #06 (C3 link performance)',
  oso08OperationsManual: 'OSO #08 (Operations Manual & checklists)',
  oso09RemoteCrewTraining: 'OSO #09 (Remote crew abnormal training)',
  oso10SafeRecoveryContainment: 'OSO #10/#12 (Safe recovery & containment)',
  oso16MultiCrewCoordination: 'OSO #16 (Multi-crew coordination)',
  oso18FlightEnvelopeProtection: 'OSO #18 (Flight envelope protection)',
  oso23EnvironmentalConditions: 'OSO #23 (Defined environmental limits)',
  oso24AdverseWeatherQualification: 'OSO #24 (Adverse weather qualification)',
  erpRobustness: 'ERP (Emergency Response Plan)',
}

export function evaluateSoraOsoReadiness(input: SoraOsoCheckInput): SoraOsoVerdict {
  const sailIdx = SORA_SAILS.indexOf(input.sail)
  const gaps: SoraOsoGap[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Reg. (EU) 2019/947 Art. 11 (SORA Operational Risk Assessment)',
    'EASA AMC1 Art. 11 (SORA 2.0/2.5 OSO Robustness Matrix & Step #9 Containment)',
    'Reg. (EU) 2019/947 UAS.SPEC.030 & UAS.SPEC.050 (Operations Manual)',
  ]

  if (!input.operationsManualVersion.trim()) {
    gaps.push({
      objective: 'UAS.SPEC.030 Operations Manual',
      required: 'low',
      actual: 'none',
      detail: 'Specify the controlled Operations Manual revision identifier for the SORA dossier.',
    })
  }

  for (const field of Object.keys(OSO_MATRIX) as OsoField[]) {
    const required = OSO_MATRIX[field][sailIdx]!
    const actual = input[field]
    if (ROBUSTNESS_RANK[actual] < ROBUSTNESS_RANK[required]) {
      gaps.push({
        objective: OSO_LABELS[field],
        required,
        actual,
        detail: `SAIL ${input.sail} requires ${required} robustness for ${OSO_LABELS[field]} (declared: ${actual}).`,
      })
    }
  }

  const enhancedContainmentRequired = sailIdx >= 3 || input.adjacentPopulatedOrControlledAirspace
  if (enhancedContainmentRequired && !input.independentFtsVerified) {
    gaps.push({
      objective: 'SORA Step #9 Enhanced Containment / Independent FTS',
      required: 'high',
      actual: 'none',
      detail: 'Independent Flight Termination System (FTS) with segregated power and C2 link is required for enhanced containment.',
    })
  }

  if (sailIdx >= 3) {
    warnings.push(`SAIL ${input.sail} operations require EASA Design Verification Report (DVR) or Certified UAS design evidence alongside the LBA/NAA SORA submission.`)
  }

  const core = {
    standard: 'EASA-SORA-2.5-OSO-v1' as const,
    sail: input.sail,
    readyForAuthorisation: gaps.length === 0,
    enhancedContainmentRequired,
    gaps,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    soraReadinessSha256: sha256Hex(canonicalJson(core)),
  }
}
