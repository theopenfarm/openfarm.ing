import { canonicalJson, sha256Hex } from './privacy'

/**
 * GDPR Art. 28(2)/(3)(g)/(4) Multi-Tier Subprocessor Chain, Change-Notification
 * Right to Object, Flow-Down Obligations & End-of-Contract Deletion Auditor.
 */

export interface SubprocessorChainEntry {
  name: string
  tier: number
  countryIso2: string
  flowDownAvvSignedArt28_4: boolean
  chapterVSafeguardValidIfNonEea: boolean
}

export interface GdprSubprocessorChainInput {
  primaryProcessorName: string
  writtenAuthorisationType: 'none' | 'specific_prior' | 'general_with_objection_right'
  /** Advance notice days provided before onboarding or replacing a subprocessor (>= 14 d floor, >= 30 d best practice). */
  changeNoticeWindowDays: number
  primaryProcessorRetainsFullLiabilityArt28_4: boolean
  endOfContractDeletionOrReturnCommittedArt28_3g: boolean
  subprocessors: SubprocessorChainEntry[]
}

const EEA_AND_ADEQUATE = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE',
  'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
  'CH', 'GB', 'JP', 'CA', 'NZ', 'KR', 'IL', 'AD', 'FO', 'GG', 'IM', 'JE', 'UY', 'AR',
])

export interface GdprSubprocessorChainVerdict {
  standard: 'GDPR-Art28-Subprocessor-Chain-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateGdprSubprocessorChain(input: GdprSubprocessorChainInput): GdprSubprocessorChainVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 28(2) (Prior Written Specific or General Authorisation & Right to Object to Subprocessor Changes)',
    'GDPR Art. 28(3)(g) (Return or Deletion of All Personal Data at End of Services)',
    'GDPR Art. 28(4) (Flow-Down of Equivalent Data-Protection Obligations & Primary Processor Liability)',
  ]

  if (input.writtenAuthorisationType === 'none') {
    violations.push('GDPR Art. 28(2): engaging subprocessors without prior specific or general written controller authorisation is unlawful.')
  }
  if (input.writtenAuthorisationType === 'general_with_objection_right') {
    if (input.changeNoticeWindowDays < 14)
      violations.push(`GDPR Art. 28(2): subprocessor change notice window (${input.changeNoticeWindowDays} d) is too short for a meaningful right to object (>= 14 d minimum, 30 d recommended).`)
    else if (input.changeNoticeWindowDays < 30)
      warnings.push(`Subprocessor change notice (${input.changeNoticeWindowDays} d): extend to 30 days to align with DSK/EDPB Art. 28 best practice.`)
  }
  if (!input.primaryProcessorRetainsFullLiabilityArt28_4) {
    violations.push('GDPR Art. 28(4): the primary processor must remain fully liable to the controller for every subprocessor failure.')
  }
  if (!input.endOfContractDeletionOrReturnCommittedArt28_3g) {
    violations.push('GDPR Art. 28(3)(g): processor agreement must guarantee certified deletion or return of all holding personal data upon contract termination.')
  }

  for (const sub of input.subprocessors) {
    const cc = sub.countryIso2.trim().toUpperCase()
    if (!sub.flowDownAvvSignedArt28_4)
      violations.push(`GDPR Art. 28(4): subprocessor "${sub.name}" (tier ${sub.tier}) lacks flow-down data-protection obligations equivalent to the primary AVV.`)
    if (!EEA_AND_ADEQUATE.has(cc) && !sub.chapterVSafeguardValidIfNonEea)
      violations.push(`GDPR Art. 44 / Ch. V: subprocessor "${sub.name}" in non-adequate country "${cc}" lacks verified EU SCCs + Transfer Impact Assessment.`)
  }

  const core = {
    standard: 'GDPR-Art28-Subprocessor-Chain-v1' as const,
    primaryProcessorName: input.primaryProcessorName.trim().slice(0, 120),
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}
