import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA Specific Category STS-01, STS-02 & PDRA Conformity Gate
 * (Implementing Regulation (EU) 2019/947 Appendix 1 & EASA AMC2-AMC7 Art. 11:
 * STS-01, STS-02, PDRA-S01, PDRA-S02, PDRA-G01, PDRA-G02, PDRA-G03).
 */

export const EASA_PREDEFINED_SCENARIOS = [
  'STS_01',
  'STS_02',
  'PDRA_S01',
  'PDRA_S02',
  'PDRA_G01',
  'PDRA_G02',
  'PDRA_G03',
] as const
export type EasaPredefinedScenario = typeof EASA_PREDEFINED_SCENARIOS[number]

export interface EasaPdraStsInput {
  scenario: EasaPredefinedScenario
  mtomKg: number
  characteristicDimensionM: number
  uasClassMark: 'C5' | 'C6' | 'none_specific_custom'
  plannedAltitudeAglM: number
  operationMode: 'vlos' | 'bvlos_with_observers' | 'bvlos_without_observers'
  maxDistanceFromPilotM: number
  controlledGroundAreaVerified: boolean
  sparselyPopulatedAreaVerified: boolean
  reservedOrSegregatedAirspace: boolean
  uncontrolledAirspaceBelow150m: boolean
  independentFtsAndGeocagingVerified: boolean
  stsTheoreticalAndPracticalCertVerified: boolean
  declarationOrPdraAuthorisationRef?: string
}

export interface EasaPdraStsVerdict {
  standard: 'EASA-2019-947-STS-PDRA-v1'
  scenario: EasaPredefinedScenario
  eligible: boolean
  requiredApprovalMechanism: 'operational_declaration' | 'naa_pdra_authorisation'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateEasaPdraSts(input: EasaPdraStsInput): EasaPdraStsVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const isSts = input.scenario === 'STS_01' || input.scenario === 'STS_02'
  const requiredApprovalMechanism: EasaPdraStsVerdict['requiredApprovalMechanism'] = isSts
    ? 'operational_declaration'
    : 'naa_pdra_authorisation'
  const legalReferences = [
    'Implementing Regulation (EU) 2019/947 Appendix 1 (STS-01 & STS-02 Standard Scenarios)',
    'EASA AMC2-AMC7 to Art. 11 of Reg. (EU) 2019/947 (PDRA-S01, PDRA-S02, PDRA-G01, PDRA-G02, PDRA-G03)',
  ]

  if (!String(input.declarationOrPdraAuthorisationRef ?? '').trim()) {
    violations.push(isSts
      ? `Reg. (EU) 2019/947 Art. 5(5): ${input.scenario} requires an acknowledged NAA operational declaration reference before flight.`
      : `Reg. (EU) 2019/947 Art. 12: ${input.scenario} requires a valid NAA operational authorisation reference (PDRA cannot be self-declared).`)
  }

  if (input.scenario === 'STS_01' || input.scenario === 'PDRA_S01') {
    if (input.scenario === 'STS_01' && input.uasClassMark !== 'C5')
      violations.push('STS-01 Appendix 1: requires a CE Class C5 UAS (or C3 with EASA C5 conversion kit). Use PDRA-S01 for custom Specific airframes.')
    if (input.mtomKg > 25)
      violations.push(`${input.scenario}: MTOM (${input.mtomKg} kg) exceeds the 25 kg limit.`)
    if (input.operationMode !== 'vlos')
      violations.push(`${input.scenario}: VLOS only; BVLOS operations are not permitted under ${input.scenario}.`)
    if (input.plannedAltitudeAglM > 120)
      violations.push(`${input.scenario}: planned height (${input.plannedAltitudeAglM} m AGL) exceeds the 120 m AGL ceiling.`)
    if (!input.controlledGroundAreaVerified)
      violations.push(`${input.scenario}: a verified controlled ground area excluding uninvolved persons is mandatory.`)
    if (!input.stsTheoreticalAndPracticalCertVerified)
      violations.push(`${input.scenario}: remote pilot must hold STS theoretical and practical skill accreditation.`)
  }
  else if (input.scenario === 'STS_02' || input.scenario === 'PDRA_S02') {
    if (input.scenario === 'STS_02' && input.uasClassMark !== 'C6')
      violations.push('STS-02 Appendix 1: requires a CE Class C6 UAS. Use PDRA-S02 for custom Specific airframes.')
    if (input.mtomKg > 25)
      violations.push(`${input.scenario}: MTOM (${input.mtomKg} kg) exceeds the 25 kg limit.`)
    if (input.plannedAltitudeAglM > 120)
      violations.push(`${input.scenario}: planned height (${input.plannedAltitudeAglM} m AGL) exceeds the 120 m AGL ceiling.`)
    const maxDist = input.operationMode === 'bvlos_with_observers' ? 2000 : 1000
    if (input.maxDistanceFromPilotM > maxDist)
      violations.push(`${input.scenario}: max distance (${input.maxDistanceFromPilotM} m) exceeds ${maxDist} m limit for ${input.operationMode}.`)
    if (!input.controlledGroundAreaVerified)
      violations.push(`${input.scenario}: controlled ground area with contingency volume and ground risk buffer is mandatory.`)
    if (!input.independentFtsAndGeocagingVerified)
      violations.push(`${input.scenario}: independent Flight Termination System (FTS) and programmable geo-caging must be verified.`)
    if (!input.stsTheoreticalAndPracticalCertVerified)
      violations.push(`${input.scenario}: remote pilot must hold STS-02 theoretical and practical competency accreditation.`)
  }
  else if (input.scenario === 'PDRA_G01') {
    if (input.characteristicDimensionM > 3)
      violations.push(`PDRA-G01: characteristic dimension (${input.characteristicDimensionM} m) exceeds the 3 m maximum.`)
    if (input.plannedAltitudeAglM > 150)
      violations.push(`PDRA-G01: planned height (${input.plannedAltitudeAglM} m AGL) exceeds the 150 m AGL ceiling.`)
    if (!input.sparselyPopulatedAreaVerified)
      violations.push('PDRA-G01: limited to sparsely populated / rural ground environments.')
    if (!input.uncontrolledAirspaceBelow150m && !input.reservedOrSegregatedAirspace)
      violations.push('PDRA-G01: requires uncontrolled airspace (Class G) or segregated airspace with tactical air-risk mitigation.')
  }
  else if (input.scenario === 'PDRA_G02') {
    if (input.characteristicDimensionM > 3)
      violations.push(`PDRA-G02: characteristic dimension (${input.characteristicDimensionM} m) exceeds the 3 m maximum.`)
    if (!input.sparselyPopulatedAreaVerified)
      violations.push('PDRA-G02: limited to sparsely populated areas.')
    if (!input.reservedOrSegregatedAirspace)
      violations.push('PDRA-G02: requires reserved or segregated airspace (e.g. ED-R / TRA) for the entire flight volume.')
  }
  else if (input.scenario === 'PDRA_G03') {
    if (input.characteristicDimensionM > 3)
      violations.push(`PDRA-G03: characteristic dimension (${input.characteristicDimensionM} m) exceeds the 3 m maximum.`)
    if (input.plannedAltitudeAglM > 30)
      violations.push(`PDRA-G03: linear agricultural/infrastructure corridor operations are capped at 30 m AGL (planned: ${input.plannedAltitudeAglM} m).`)
    if (!input.sparselyPopulatedAreaVerified)
      violations.push('PDRA-G03: limited to sparsely populated areas along the pre-programmed corridor.')
  }

  const core = {
    standard: 'EASA-2019-947-STS-PDRA-v1' as const,
    scenario: input.scenario,
    eligible: violations.length === 0,
    requiredApprovalMechanism,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
