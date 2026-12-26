import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * EU NIS2 Directive (Dir. (EU) 2022/2555) & German BSIG Food-Production /
 * Agri-Supply-Chain Incident Reporting (24 h Early Warning, 72 h Assessment,
 * 1-Month Final Report) & Parallel GDPR Art. 33 Breach Coordination Gate.
 */

export interface Nis2IncidentAuditInput {
  entityName: string
  /** NIS2 Annex II Food Production/Processing/Distribution important-entity thresholds. */
  employeeCount: number
  annualTurnoverEur: number
  isFoodProductionOrSupplyChainEntity: boolean
  /** Active significant cyber incident tracking. */
  significantIncidentActive: boolean
  /** Required while an incident is active that has to be reported. */
  hoursSinceIncidentAwareness?: number
  bsi24hEarlyWarningSubmitted?: boolean
  bsi72hIncidentAssessmentSubmitted?: boolean
  bsi30dFinalReportSubmitted?: boolean
  /** Parallel GDPR Art. 33 coordination when personal data is also affected. */
  personalDataAlsoCompromised: boolean
  gdprArt33SupervisoryNoticeSubmitted?: boolean
  /** NIS2 Art. 21 baseline cyber risk-management controls. */
  mfaAndImmutableBackupsVerified: boolean
  supplyChainVendorRiskAssessed: boolean
}

export interface Nis2IncidentAuditVerdict {
  standard: 'EU-NIS2-2022-2555-BSIG-GDPR-Art33-v1'
  nis2InScope: boolean
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

export function evaluateNis2AndGdprIncident(input: Nis2IncidentAuditInput): Nis2IncidentAuditVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'EU NIS2 Directive (EU) 2022/2555 Annex II & Art. 21 (Food-Supply Important-Entity Cyber Risk Management)',
    'EU NIS2 Art. 23 & German BSIG (24 h Early Warning, 72 h Incident Assessment, 1-Month Final Report to BSI)',
    'GDPR Art. 33 (Parallel 72-Hour Supervisory Authority Personal Data Breach Notification)',
  ]

  const nis2InScope = input.isFoodProductionOrSupplyChainEntity
    && (input.employeeCount >= 50 || input.annualTurnoverEur >= 10_000_000)

  if (nis2InScope) {
    if (!input.mfaAndImmutableBackupsVerified)
      violations.push('NIS2 Art. 21(2)(c)/(j): in-scope food-supply entities must enforce MFA and immutable backup/business-continuity controls.')
    if (!input.supplyChainVendorRiskAssessed)
      violations.push('NIS2 Art. 21(2)(d): document cybersecurity risk assessments for critical telemetry, dock, and cloud suppliers.')
  }

  if (input.significantIncidentActive && (nis2InScope || input.personalDataAlsoCompromised)) {
    requireFacts('the reporting deadlines of an active incident run from it', { hoursSinceIncidentAwareness: input.hoursSinceIncidentAwareness })
    const hrs = input.hoursSinceIncidentAwareness!
    if (nis2InScope) {
      if (hrs > 24 && input.bsi24hEarlyWarningSubmitted !== true)
        violations.push(`NIS2 Art. 23(4)(a) / BSIG: 24-hour early warning to BSI/CSIRT is overdue (${hrs} h since awareness).`)
      if (hrs > 72 && input.bsi72hIncidentAssessmentSubmitted !== true)
        violations.push(`NIS2 Art. 23(4)(b) / BSIG: 72-hour formal incident assessment with initial IOCs is overdue (${hrs} h since awareness).`)
      if (hrs > 720 && input.bsi30dFinalReportSubmitted !== true)
        violations.push('NIS2 Art. 23(4)(d) / BSIG: 1-month final incident root-cause report to BSI is overdue.')
    }
    if (input.personalDataAlsoCompromised && hrs > 72 && input.gdprArt33SupervisoryNoticeSubmitted !== true) {
      violations.push(`GDPR Art. 33(1): parallel personal-data breach notification to the competent data-protection authority is overdue (${hrs} h > 72 h).`)
    }
  }

  const core = {
    standard: 'EU-NIS2-2022-2555-BSIG-GDPR-Art33-v1' as const,
    entityName: input.entityName.trim().slice(0, 120),
    nis2InScope,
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
