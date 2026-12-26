import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EASA Specific Category LUC (Light UAS Operator Certificate, Part C UAS.LUC.010-080),
 * Operations Manual (AMC1 UAS.SPEC.030(3)(e)), Emergency Response Plan (AMC1 UAS.SPEC.050(1)(b)),
 * Pre-Flight Site Survey & Uninvolved-Person Briefing (UAS.SPEC.050(1)(d)), and
 * EU Declaration of Conformity / Airframe Change Control (Reg. (EU) 2019/945, UAS.LUC.070).
 */

export interface EasaLucOmAuditInput {
  operatorName: string
  /** True when operator holds or applies for a Light UAS Operator Certificate (Part C). */
  holdsOrAppliesForLuc: boolean
  accountableManagerNamed: boolean
  safetyManagerNamedAndIndependent: boolean
  operationsManualVersion: string
  operationsManualLastReviewedIso: string
  /** ERP covers flyaway, C2 loss, LiPo fire, manned airprox, and third-party injury. */
  erpCoversAllFiveEmergencyScenarios: boolean
  lastErpDrillDateIso: string
  siteSurveyCompletedForParcel: boolean
  uninvolvedPersonBriefingDocumented: boolean
  euDeclarationOfConformityOnFile: boolean
  unapprovedAirframeModificationsPresent: boolean
  /** True when a subcontracted or external remote pilot flies the operation. */
  externalPilotAssigned: boolean
  /** Required for an external pilot. */
  externalPilotOmAcknowledgementSigned?: boolean
  technicalLogbookRetentionYears: number
  evaluatedAtIso?: string
}

export interface EasaLucOmAuditVerdict {
  standard: 'EASA-2019-947-PartC-LUC-OM-ERP-v1'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  auditSha256: string
}

const MS_PER_DAY = 86_400_000

export function evaluateEasaLucAndOmCompliance(input: EasaLucOmAuditInput): EasaLucOmAuditVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Implementing Regulation (EU) 2019/947 Part C (UAS.LUC.010-080 Light UAS Operator Certificate & SMS)',
    'AMC1 UAS.SPEC.030(3)(e) (Operations Manual Currency & Crew Acknowledgement)',
    'AMC1 UAS.SPEC.050(1)(b)/(d)/(g) (ERP Annual Drill, Site Survey & 3-Year Technical Logbook)',
    'Delegated Regulation (EU) 2019/945 (EU Declaration of Conformity & Airframe Change Control)',
  ]

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  if (!Number.isFinite(nowMs)) {
    violations.push('Unreadable evaluation timestamp; LUC / Operations Manual audit failed closed.')
  }

  if (!input.operationsManualVersion.trim()) {
    violations.push('AMC1 UAS.SPEC.030(3)(e): controlled Operations Manual version identifier is required.')
  }

  const omReviewedMs = Date.parse(input.operationsManualLastReviewedIso)
  if (!Number.isFinite(omReviewedMs)) {
    violations.push('AMC1 UAS.SPEC.030(3)(e): missing or unreadable Operations Manual review date.')
  }
  else if (Number.isFinite(nowMs) && (nowMs - omReviewedMs) / MS_PER_DAY > 365) {
    violations.push('AMC1 UAS.SPEC.030(3)(e): Operations Manual annual review is overdue (> 365 days); review and re-approve before Specific-category flights.')
  }

  if (input.holdsOrAppliesForLuc) {
    if (!input.accountableManagerNamed)
      violations.push('UAS.LUC.030(2)(a): LUC Safety Management System requires a named Accountable Manager with financial authority.')
    if (!input.safetyManagerNamedAndIndependent)
      violations.push('UAS.LUC.030(2)(b): LUC Safety Management System requires an appointed Safety Manager for independent safety oversight.')
  }
  else if (!input.accountableManagerNamed) {
    warnings.push('Appoint a named Accountable Manager to streamline Specific-category SORA renewals and future LUC applications.')
  }

  if (!input.erpCoversAllFiveEmergencyScenarios) {
    violations.push('AMC1 UAS.SPEC.050(1)(b): Emergency Response Plan must cover flyaway, C2 loss, LiPo battery fire, manned aircraft airprox, and third-party injury.')
  }

  const drillMs = Date.parse(input.lastErpDrillDateIso)
  if (!Number.isFinite(drillMs)) {
    violations.push('AMC1 UAS.SPEC.050(1)(b): missing or unreadable Emergency Response Plan tabletop/live drill date.')
  }
  else if (Number.isFinite(nowMs) && (nowMs - drillMs) / MS_PER_DAY > 365) {
    violations.push('AMC1 UAS.SPEC.050(1)(b): annual Emergency Response Plan tabletop or live drill is overdue (> 365 days).')
  }

  if (!input.siteSurveyCompletedForParcel) {
    violations.push('UAS.SPEC.050(1)(d): pre-flight operational site survey (obstacles, controlled ground area, emergency landing spots, LuftVO §21h zones) is mandatory.')
  }
  if (!input.uninvolvedPersonBriefingDocumented) {
    violations.push('UAS.SPEC.050(1)(d): safety briefing for involved farm crew and observers must be documented before flight.')
  }
  if (!input.euDeclarationOfConformityOnFile) {
    violations.push('Reg. (EU) 2019/945: EU Declaration of Conformity (DoC) or Specific-category design verification evidence must be on file.')
  }
  if (input.unapprovedAirframeModificationsPresent) {
    violations.push('UAS.LUC.070 / Reg. (EU) 2019/945: unapproved airframe/payload modifications invalidate C-class marking and Specific authorisation; complete change-management review first.')
  }
  if (input.externalPilotAssigned)
    requireFacts('an external pilot flies the operation', { externalPilotOmAcknowledgementSigned: input.externalPilotOmAcknowledgementSigned })
  if (input.externalPilotAssigned && !input.externalPilotOmAcknowledgementSigned) {
    violations.push('UAS.SPEC.050(1)(e): subcontracted or external remote pilot must sign written Operations Manual acknowledgement prior to dispatch.')
  }
  if (input.technicalLogbookRetentionYears < 3) {
    violations.push(`UAS.SPEC.050(1)(g) / UAS.LUC.040: operational and maintenance logbook retention (${input.technicalLogbookRetentionYears} yr) is below the 3-year EASA minimum.`)
  }

  const core = {
    standard: 'EASA-2019-947-PartC-LUC-OM-ERP-v1' as const,
    operatorName: input.operatorName.trim().slice(0, 120),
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
