import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * GDPR Art. 7 Consent Lifecycle & Art. 8 Minor Age Guard (16 yr in Germany)
 * plus GDPR Art. 22 Automated Decision-Making & Human-in-the-Loop Safeguards
 * (Art. 13(2)(f) / Art. 15(1)(h) logic disclosure & right to human intervention).
 */

export interface GdprConsentArt22Input {
  workflowName: string
  /** True when processing relies on GDPR Art. 6(1)(a) consent. */
  reliesOnConsent: boolean
  consentGranularAndUnbundled?: boolean
  preTickedBoxesAbsent?: boolean
  withdrawalAsEasyAsOptIn?: boolean
  proofOfConsentVersionLogged?: boolean
  /** Required when consent is relied on: the youngest person who may give it. */
  dataSubjectMinAgeYears?: number
  /** True when an algorithm produces a decision with legal or similarly significant effects on a person. */
  automatedDecisionSignificantEffect: boolean
  /** True when a qualified human meaningfully reviews and can override the output before effect. */
  meaningfulHumanReviewBeforeEffect?: boolean
  art22ExceptionGround?: 'none' | 'explicit_consent' | 'contract_necessity' | 'union_or_member_state_law'
  rightToContestAndHumanInterventionReady?: boolean
  meaningfulLogicInformationDisclosedArt13?: boolean
}

export interface GdprConsentArt22Verdict {
  standard: 'GDPR-Art7-Art8-Art22-Audit-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateGdprConsentAndArt22(input: GdprConsentArt22Input): GdprConsentArt22Verdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'GDPR Art. 7(1)-(4) (Freely Given, Granular, Demonstrable, Easily Withdrawable Consent)',
    'GDPR Art. 8 (Child Consent Age Threshold: 16 Years in Germany)',
    'GDPR Art. 22(1)-(4) & Art. 13(2)(f) / Art. 15(1)(h) (Automated Decision-Making & Human Review)',
  ]

  if (input.reliesOnConsent) {
    requireFacts('the consent of a child under 16 does not count', { dataSubjectMinAgeYears: input.dataSubjectMinAgeYears })
    if (input.consentGranularAndUnbundled !== true)
      violations.push('GDPR Art. 7(4): bundled or conditional consent fails the freely-given requirement; separate each purpose.')
    if (input.preTickedBoxesAbsent !== true)
      violations.push('GDPR Art. 4(11) & Recital 32 (CJEU Planet49): pre-ticked checkboxes or silence do not constitute valid consent.')
    if (input.withdrawalAsEasyAsOptIn !== true)
      violations.push('GDPR Art. 7(3): withdrawing consent must be as simple and accessible as giving it.')
    if (input.proofOfConsentVersionLogged !== true)
      violations.push('GDPR Art. 7(1): controller must log timestamped proof of consent text version and opt-in channel.')
    if (input.dataSubjectMinAgeYears! < 16)
      violations.push(`GDPR Art. 8(1): digital consent in Germany requires age >= 16 years (recorded: ${input.dataSubjectMinAgeYears}) or verified parental authorisation.`)
  }

  if (input.automatedDecisionSignificantEffect) {
    const solelyAutomated = input.meaningfulHumanReviewBeforeEffect !== true
    if (solelyAutomated) {
      const hasException = input.art22ExceptionGround && input.art22ExceptionGround !== 'none'
      if (!hasException) {
        violations.push('GDPR Art. 22(1): solely automated decisions producing legal or similarly significant effects on individuals are prohibited without an Art. 22(2) legal ground.')
      }
      if (input.rightToContestAndHumanInterventionReady !== true) {
        violations.push('GDPR Art. 22(3): automated decisions require safeguards guaranteeing human intervention, expression of view, and right to contest.')
      }
    }
    if (input.meaningfulLogicInformationDisclosedArt13 !== true) {
      violations.push('GDPR Art. 13(2)(f) / Art. 15(1)(h): disclose the existence of automated profiling/scoring, meaningful information about the logic involved, and envisaged consequences.')
    }
  }

  const core = {
    standard: 'GDPR-Art7-Art8-Art22-Audit-v1' as const,
    workflowName: input.workflowName.trim().slice(0, 120),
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
