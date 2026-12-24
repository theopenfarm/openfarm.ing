import { randomBytes } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { STATUTORY_RETENTION } from '../statutory-retention'
import { recordHoldingAudit } from './holding-audit'
import { canonicalJson, sha256Hex } from './privacy'

/**
 * Comprehensive GDPR (Regulation (EU) 2016/679) & German BDSG Operational
 * Governance Engine:
 *
 * 1. Art. 33 / 34 Personal Data Breach 72-Hour Notification Register & Triage
 * 2. Art. 35 / 36 Data Protection Impact Assessment (DPIA / DSFA) Evaluator
 * 3. Art. 30 Record of Processing Activities (RoPA) & Art. 28 / Ch. V Transfer Auditor
 * 4. Art. 12(3) / Art. 15-22 DSAR 1-Month SLA & Art. 18 Processing Restriction Ledger
 */

export const NS_GDPR_BREACHES = 'security:gdpr_breaches'
export const NS_GDPR_DSAR = 'security:gdpr_dsar'

// ---------------------------------------------------------------------------
// 1. GDPR Art. 33 / 34 Personal Data Breach Ledger (72-Hour Supervisory Duty)
// ---------------------------------------------------------------------------

export const GDPR_BREACH_DATA_CATEGORIES = [
  'credentials_or_pins',
  'contact_and_account',
  'aerial_or_cctv_imagery',
  'location_and_telemetry',
  'financial_or_iban',
  'special_category_art9',
] as const
export type GdprBreachDataCategory = typeof GDPR_BREACH_DATA_CATEGORIES[number]

export const GDPR_BREACH_IMPACTS = ['confidentiality', 'integrity', 'availability'] as const
export type GdprBreachImpact = typeof GDPR_BREACH_IMPACTS[number]

export interface GdprBreachRecord {
  breachId: string
  farmId: number
  title: string
  discoveredAt: string
  becameAwareAt: string
  recordedAt: string
  affectedDataCategories: GdprBreachDataCategory[]
  impacts: GdprBreachImpact[]
  estimatedAffectedSubjects: number
  dataEncryptedWithUncompromisedKey: boolean
  containmentActions: string
  triageOutcome: 'low_unlikely_internal_only' | 'notify_authority_72h' | 'high_risk_notify_authority_and_subjects'
  notifyAuthorityRequired: boolean
  notifySubjectsRequired: boolean
  authorityDeadlineAt: string | null
  authorityNotifiedAt: string | null
  authorityReference: string | null
  lateNotificationReason: string | null
  subjectsNotifiedAt: string | null
  recordedBy: string
  recordSha256: string
}

const BREACH_72H_MS = 72 * 3_600_000

function triageGdprBreach(input: {
  affectedDataCategories: readonly GdprBreachDataCategory[]
  impacts: readonly GdprBreachImpact[]
  estimatedAffectedSubjects: number
  dataEncryptedWithUncompromisedKey: boolean
}): Pick<GdprBreachRecord, 'triageOutcome' | 'notifyAuthorityRequired' | 'notifySubjectsRequired'> {
  const hasHighSensitivity = input.affectedDataCategories.some(c =>
    c === 'special_category_art9' || c === 'credentials_or_pins' || c === 'financial_or_iban' || c === 'aerial_or_cctv_imagery',
  )
  const confidentialityLost = input.impacts.includes('confidentiality')

  // Art. 34(3)(a): strong uncompromised encryption renders confidentiality breach unlikely to cause high risk to subjects
  if (input.dataEncryptedWithUncompromisedKey && confidentialityLost && input.impacts.length === 1) {
    return {
      triageOutcome: 'low_unlikely_internal_only',
      notifyAuthorityRequired: false,
      notifySubjectsRequired: false,
    }
  }
  if (hasHighSensitivity || input.estimatedAffectedSubjects >= 25) {
    return {
      triageOutcome: 'high_risk_notify_authority_and_subjects',
      notifyAuthorityRequired: true,
      notifySubjectsRequired: true,
    }
  }
  return {
    triageOutcome: 'notify_authority_72h',
    notifyAuthorityRequired: true,
    notifySubjectsRequired: false,
  }
}

export function recordGdprBreach(input: {
  farmId: number
  title: string
  discoveredAtIso: string
  becameAwareAtIso?: string
  affectedDataCategories: GdprBreachDataCategory[]
  impacts: GdprBreachImpact[]
  estimatedAffectedSubjects: number
  dataEncryptedWithUncompromisedKey: boolean
  containmentActions: string
  recordedBy: string
  now?: Date
}): GdprBreachRecord {
  const now = input.now ?? new Date()
  const discoveredMs = Date.parse(input.discoveredAtIso)
  const awareMs = input.becameAwareAtIso ? Date.parse(input.becameAwareAtIso) : discoveredMs
  if (!Number.isFinite(discoveredMs) || !Number.isFinite(awareMs) || discoveredMs > now.getTime() || awareMs > now.getTime())
    throw new RangeError('Breach discovery and awareness timestamps must be valid ISO timestamps not in the future.')
  const title = input.title.trim().slice(0, 180)
  const containmentActions = input.containmentActions.trim().slice(0, 1200)
  if (title.length < 5 || containmentActions.length < 10)
    throw new RangeError('Provide a breach title (>= 5 chars) and containment actions (>= 10 chars).')
  if (input.affectedDataCategories.length === 0 || input.impacts.length === 0)
    throw new RangeError('Specify at least one affected data category and CIA impact.')

  const triage = triageGdprBreach(input)
  const breachId = `BRCH-${randomBytes(5).toString('hex').toUpperCase()}`
  const core = {
    breachId,
    farmId: input.farmId,
    title,
    discoveredAt: new Date(discoveredMs).toISOString(),
    becameAwareAt: new Date(awareMs).toISOString(),
    recordedAt: now.toISOString(),
    affectedDataCategories: [...new Set(input.affectedDataCategories)],
    impacts: [...new Set(input.impacts)],
    estimatedAffectedSubjects: Math.max(0, Math.floor(input.estimatedAffectedSubjects)),
    dataEncryptedWithUncompromisedKey: input.dataEncryptedWithUncompromisedKey,
    containmentActions,
    ...triage,
    authorityDeadlineAt: triage.notifyAuthorityRequired ? new Date(awareMs + BREACH_72H_MS).toISOString() : null,
    authorityNotifiedAt: null,
    authorityReference: null,
    lateNotificationReason: null,
    subjectsNotifiedAt: null,
    recordedBy: input.recordedBy.trim().slice(0, 120),
  }
  const record: GdprBreachRecord = {
    ...core,
    recordSha256: sha256Hex(canonicalJson(core)),
  }
  opsKvSet(NS_GDPR_BREACHES, `${input.farmId}:${breachId}`, record, null)
  recordHoldingAudit(input.farmId, {
    actor: record.recordedBy,
    action: 'gdpr.breach_recorded',
    target: breachId,
    outcome: triage.notifySubjectsRequired ? 'warn' : 'allow',
    metadata: { triageOutcome: triage.triageOutcome, authorityDeadlineAt: record.authorityDeadlineAt },
  })
  return record
}

export function markGdprBreachNotified(input: {
  farmId: number
  breachId: string
  authorityReference?: string
  lateNotificationReason?: string
  subjectsNotified?: boolean
  actor: string
  now?: Date
}): GdprBreachRecord | null {
  const now = input.now ?? new Date()
  const key = `${input.farmId}:${input.breachId.trim()}`
  const updated = opsKvTransaction(() => {
    const existing = opsKvGet<GdprBreachRecord>(NS_GDPR_BREACHES, key, now.getTime(), true)
    if (!existing)
      return null
    const ref = input.authorityReference?.trim().slice(0, 120) || existing.authorityReference
    const authorityNotifiedAt = ref ? (existing.authorityNotifiedAt ?? now.toISOString()) : existing.authorityNotifiedAt
    const deadlineMs = existing.authorityDeadlineAt ? Date.parse(existing.authorityDeadlineAt) : Number.NaN
    const isLate = authorityNotifiedAt && Number.isFinite(deadlineMs) && Date.parse(authorityNotifiedAt) > deadlineMs
    const lateReason = input.lateNotificationReason?.trim().slice(0, 500) || existing.lateNotificationReason
    if (isLate && !lateReason)
      throw new RangeError('GDPR Art. 33(1): notification past the 72-hour deadline requires a documented lateNotificationReason.')

    const { recordSha256: _old, ...rest } = existing
    const nextCore = {
      ...rest,
      authorityReference: ref,
      authorityNotifiedAt,
      lateNotificationReason: lateReason,
      subjectsNotifiedAt: input.subjectsNotified ? (existing.subjectsNotifiedAt ?? now.toISOString()) : existing.subjectsNotifiedAt,
    }
    const next: GdprBreachRecord = { ...nextCore, recordSha256: sha256Hex(canonicalJson(nextCore)) }
    opsKvSet(NS_GDPR_BREACHES, key, next, null)
    return next
  })
  if (updated) {
    recordHoldingAudit(input.farmId, {
      actor: input.actor,
      action: 'gdpr.breach_notification_logged',
      target: updated.breachId,
      outcome: 'allow',
      metadata: { authorityReference: updated.authorityReference, subjectsNotified: Boolean(updated.subjectsNotifiedAt) },
    })
  }
  return updated
}

export function listGdprBreaches(farmId: number, now = new Date()): Array<GdprBreachRecord & { overdue72h: boolean, hoursUntilDeadline: number | null }> {
  const nowMs = now.getTime()
  return opsKvList<GdprBreachRecord>(NS_GDPR_BREACHES, nowMs, true, `${farmId}:`)
    .map((row) => {
      const r = row.value
      const deadlineMs = r.authorityDeadlineAt ? Date.parse(r.authorityDeadlineAt) : Number.NaN
      const pending = r.notifyAuthorityRequired && !r.authorityNotifiedAt
      const hoursUntilDeadline = pending && Number.isFinite(deadlineMs)
        ? Number(((deadlineMs - nowMs) / 3_600_000).toFixed(1))
        : null
      const overdue72h = pending && Number.isFinite(deadlineMs) && deadlineMs < nowMs
      return { ...r, overdue72h, hoursUntilDeadline }
    })
    .sort((a, b) => b.becameAwareAt.localeCompare(a.becameAwareAt) || b.breachId.localeCompare(a.breachId))
}

export function summarizeGdprBreaches(farmId: number, now = new Date()) {
  const items = listGdprBreaches(farmId, now)
  return {
    total: items.length,
    unnotifiedAuthorityCount: items.filter(i => i.notifyAuthorityRequired && !i.authorityNotifiedAt).length,
    overdue72hCount: items.filter(i => i.overdue72h).length,
    unnotifiedSubjectsCount: items.filter(i => i.notifySubjectsRequired && !i.subjectsNotifiedAt).length,
  }
}

// ---------------------------------------------------------------------------
// 2. GDPR Art. 35 / 36 Data Protection Impact Assessment (DPIA / DSFA)
// ---------------------------------------------------------------------------

export interface GdprDpiaInput {
  activityName: string
  systematicMonitoringOfPublicOrPerimeter: boolean
  aerialOpticalOrThermalCapture: boolean
  automatedAiClassificationUsed: boolean
  vulnerableSubjectsPossible: boolean
  geofencePropertyClippingEnabled: boolean
  hardwarePrivacyMasksVerified: boolean
  exifMetadataStrippingEnabled: boolean
  autoPurgeRetentionHours: number
  bdsgSection4SignagePosted: boolean
  encryptionAtRestAndTransitVerified: boolean
  dpoConsulted: boolean
  humanOversightForAlertsVerified: boolean
  evaluatedAtIso?: string
}

export interface GdprDpiaVerdict {
  standard: 'GDPR-Art35-DPIA-v1'
  dpiaLegallyMandatory: boolean
  mandatoryTriggers: string[]
  mitigationGaps: string[]
  residualRiskLevel: 'low' | 'moderate' | 'high'
  priorConsultationArt36Required: boolean
  nextReviewDueIso: string
  legalReferences: string[]
  dpiaSha256: string
}

export function evaluateGdprDpia(input: GdprDpiaInput): GdprDpiaVerdict {
  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  const mandatoryTriggers: string[] = []
  if (input.systematicMonitoringOfPublicOrPerimeter)
    mandatoryTriggers.push('GDPR Art. 35(3)(c) / DSK Muss-Liste: systematic monitoring of a publicly accessible area or farm perimeter.')
  if (input.aerialOpticalOrThermalCapture)
    mandatoryTriggers.push('DSK Muss-Liste / Art. 35(1): aerial drone optical/thermal sensor deployment capable of capturing identifiable persons or neighbouring properties.')
  if (input.automatedAiClassificationUsed)
    mandatoryTriggers.push('GDPR Art. 35(3)(a): innovative AI-assisted sensor fusion/classification affecting individuals.')
  if (input.vulnerableSubjectsPossible)
    mandatoryTriggers.push('EDPB WP248 criterion 7: data subjects may include employees, farm workers, or passers-by (vulnerable/asymmetric relationship).')

  const dpiaLegallyMandatory = mandatoryTriggers.length > 0
  const mitigationGaps: string[] = []

  if (input.aerialOpticalOrThermalCapture && !input.geofencePropertyClippingEnabled)
    mitigationGaps.push('GDPR Art. 25: enable strict property-line geofence clipping so sensors do not record neighbouring plots or public roads.')
  if ((input.systematicMonitoringOfPublicOrPerimeter || input.aerialOpticalOrThermalCapture) && !input.hardwarePrivacyMasksVerified)
    mitigationGaps.push('GDPR Art. 25 / BDSG §4: verify SHA-256 signed hardware privacy_masks polygons over adjacent roads, footpaths, and neighbours.')
  if (!input.exifMetadataStrippingEnabled)
    mitigationGaps.push('GDPR Art. 5(1)(c) data minimisation: strip EXIF/XMP GPS metadata from uploaded or exported field imagery.')
  if (!Number.isFinite(input.autoPurgeRetentionHours) || input.autoPurgeRetentionHours <= 0 || input.autoPurgeRetentionHours > 168)
    mitigationGaps.push(`GDPR Art. 5(1)(e) & BDSG §4: automatic purge retention (${input.autoPurgeRetentionHours} h) must be configured at <= 72 h (max 168 h with documented justification).`)
  if ((input.systematicMonitoringOfPublicOrPerimeter || input.aerialOpticalOrThermalCapture) && !input.bdsgSection4SignagePosted)
    mitigationGaps.push('BDSG §4(2) & GDPR Art. 13: post layered transparency signage at all monitored entrances.')
  if (!input.encryptionAtRestAndTransitVerified)
    mitigationGaps.push('GDPR Art. 32: verify TLS 1.2+/1.3 in transit and AES-256-GCM / secure storage at rest.')
  if (dpiaLegallyMandatory && !input.dpoConsulted)
    mitigationGaps.push('GDPR Art. 35(2): seek and document the advice of the Data Protection Officer (DPO) or privacy lead.')
  if (input.automatedAiClassificationUsed && !input.humanOversightForAlertsVerified)
    mitigationGaps.push('GDPR Art. 22 & EU AI Act Art. 14: verify human-in-the-loop oversight before any adverse action.')

  const residualRiskLevel: GdprDpiaVerdict['residualRiskLevel'] = mitigationGaps.length >= 3 || (!input.hardwarePrivacyMasksVerified && input.systematicMonitoringOfPublicOrPerimeter)
    ? 'high'
    : mitigationGaps.length > 0
      ? 'moderate'
      : 'low'

  const priorConsultationArt36Required = dpiaLegallyMandatory && residualRiskLevel === 'high'
  const safeNow = Number.isFinite(nowMs) ? nowMs : Date.now()
  const nextReviewDueIso = new Date(safeNow + 365 * 86_400_000).toISOString().slice(0, 10)
  const legalReferences = [
    'GDPR Art. 25 (Data Protection by Design and by Default)',
    'GDPR Art. 32 (Security of Processing)',
    'GDPR Art. 35 & Art. 36 (DPIA & Prior Supervisory Consultation)',
    'BDSG §4 (Video Surveillance of Publicly Accessible Spaces)',
  ]

  const core = {
    standard: 'GDPR-Art35-DPIA-v1' as const,
    activityName: input.activityName.trim().slice(0, 160),
    dpiaLegallyMandatory,
    mandatoryTriggers,
    mitigationGaps,
    residualRiskLevel,
    priorConsultationArt36Required,
    nextReviewDueIso,
    legalReferences,
  }

  return {
    ...core,
    dpiaSha256: sha256Hex(canonicalJson(core)),
  }
}

// ---------------------------------------------------------------------------
// 3. GDPR Art. 30 Record of Processing Activities (RoPA) & Art. 28 / Ch. V
// ---------------------------------------------------------------------------

export interface RopaActivityEntry {
  activityId: string
  name: string
  lawfulBasis: string
  purposes: string[]
  dataSubjectCategories: string[]
  personalDataCategories: string[]
  recipientCategories: string[]
  retentionSchedule: string
  technicalOrganisationalMeasures: string[]
  thirdCountryTransfer: string
}

export function buildHoldingGdprRopa(input: {
  farmId: number
  farmName: string
  controllerName: string
  dpoContactEmail: string
  securityRetentionHours: number
  dpiaCompletedAt: string | null
  now?: Date
}) {
  const now = input.now ?? new Date()
  const activities: RopaActivityEntry[] = [
    {
      activityId: 'ropa-auth-team',
      name: 'Account authentication, MFA, and holding role delegation',
      lawfulBasis: 'GDPR Art. 6(1)(b) contract; Art. 6(1)(f) security',
      purposes: ['Session authentication', 'Scoped role delegation', 'Tamper-evident audit trail'],
      dataSubjectCategories: ['Holding owner', 'Co-managers', 'Agronomists', 'Contractors', 'Night-watch operators'],
      personalDataCategories: ['Name', 'Email', 'Salted password/TOTP hashes', 'Masked IP address', 'Audit action log'],
      recipientCategories: ['Holding owner', 'EU/EEA hosting infrastructure'],
      retentionSchedule: 'Active account lifetime; erased on Art. 17 deletion unless subject to statutory retention',
      technicalOrganisationalMeasures: ['TOTP 2FA & step-up auth', 'Scoped API keys', 'Hash-chained audit log', 'PRAGMA secure_delete=ON'],
      thirdCountryTransfer: 'None (EU/EEA processing)',
    },
    {
      activityId: 'ropa-aviation-scouting',
      name: 'Aerial scouting, EASA flight logging, and Remote ID compliance',
      lawfulBasis: 'GDPR Art. 6(1)(c) legal obligation (Reg. (EU) 2019/947 & 376/2014); Art. 6(1)(b)',
      purposes: ['Parcel crop/weed/wildlife surveys', 'EASA UAS.SPEC.050 flight logbook', 'Occurrence reporting'],
      dataSubjectCategories: ['Remote pilots', 'Holding owner', 'Incidental passers-by (minimised)'],
      personalDataCategories: ['EASA Operator Registration ID', 'Pilot competency records', 'Flight telemetry', 'Field-clipped imagery'],
      recipientCategories: ['Holding owner', 'LBA / National Aviation Authority on lawful request', 'Aviation insurer'],
      retentionSchedule: STATUTORY_RETENTION.flightLogs.basis,
      technicalOrganisationalMeasures: ['Field-boundary orthomosaic clipping', 'EXIF GPS stripping', 'Private operator suffix blocked from Remote ID'],
      thirdCountryTransfer: 'None (EU/EEA processing)',
    },
    {
      activityId: 'ropa-plant-protection',
      name: 'Plant protection (Spritzbuch) and fertiliser documentation',
      lawfulBasis: 'GDPR Art. 6(1)(c) legal obligation (PflSchG §11, Reg. (EC) 1107/2009 Art. 67, Reg. (EU) 2023/564, DüV §10)',
      purposes: ['Statutory electronic spray journal', 'Nutrient balance compliance', 'PHI/REI field safety lockouts'],
      dataSubjectCategories: ['Certified applicators (Sachkundenachweis)', 'Contractors', 'Holding owner'],
      personalDataCategories: ['Applicator name', 'Sachkundenachweis ID', 'Fortbildung dates', 'Application timestamps & parcel IDs'],
      recipientCategories: ['Holding owner', 'Plant protection & agricultural inspection authorities'],
      retentionSchedule: `${STATUTORY_RETENTION.plantProtection.basis}; ${STATUTORY_RETENTION.fertiliser.basis}`,
      technicalOrganisationalMeasures: ['Ed25519 signed ISOXML prescriptions', 'SHA-256 sealed journal CSV/JSON', 'Art. 17(3)(b) anonymized retention'],
      thirdCountryTransfer: 'None (EU/EEA processing)',
    },
    {
      activityId: 'ropa-livestock-tierschg',
      name: 'Livestock herding welfare, veterinary (TAMG), and Kitzrettung rescue',
      lawfulBasis: 'GDPR Art. 6(1)(c) legal obligation (TierSchG, Reg. (EU) 2019/6, TAMG); Art. 6(1)(f) animal welfare',
      purposes: ['TierSchG §3 herding audit logs', 'TAMG withdrawal lockouts', 'Expiring volunteer Kitzrettung rescue links'],
      dataSubjectCategories: ['Holding staff', 'Veterinarians', 'Kitzrettung hunters & volunteers'],
      personalDataCategories: ['Operator/volunteer name', 'Veterinary prescription reference', 'Rescued timestamp'],
      recipientCategories: ['Holding owner', 'Veterinäramt on inspection', 'Volunteers holding expiring capability link'],
      retentionSchedule: `${STATUTORY_RETENTION.veterinaryTreatments.basis}; rescue links auto-expire in <= 24 h`,
      technicalOrganisationalMeasures: ['Expiring high-entropy capability tokens', 'Referrer-Policy: no-referrer & noindex', 'SHA-256 welfare certificates'],
      thirdCountryTransfer: 'None (EU/EEA processing)',
    },
    {
      activityId: 'ropa-perimeter-security',
      name: 'Farm perimeter security, thermal monitoring, and Legal Hold vault',
      lawfulBasis: 'GDPR Art. 6(1)(f) legitimate interest & German BDSG §4; Art. 17(3)(e) legal claims',
      purposes: ['Rural asset theft & fire prevention', 'Predator Wolfsriss evidence', 'Authorized delivery-pass verification'],
      dataSubjectCategories: ['Farm staff', 'Authorized delivery drivers', 'Unauthorised intruders (observation-only standoff)'],
      personalDataCategories: ['Delivery pass identifier', 'Thermal/sensor trigger logs', 'Privacy-masked incident metadata'],
      recipientCategories: ['Holding owner', 'Licensed GewO §34a control room (if configured)', 'Police/insurer under Legal Hold'],
      retentionSchedule: `Automatic purge after ${input.securityRetentionHours} hours unless frozen under Legal Hold (Art. 17(3)(e))`,
      technicalOrganisationalMeasures: ['Hardware privacy_masks digest', 'BDSG §4 signage', 'Hourly PurgeExpiredSecurityClips with deletion receipt', 'Step-up auth for evidence export'],
      thirdCountryTransfer: 'None by default (verify Chapter V safeguards before configuring external webhooks)',
    },
  ]

  const core = {
    standard: 'GDPR-Art30-RoPA-v1' as const,
    generatedAt: now.toISOString(),
    farmId: input.farmId,
    farmName: input.farmName,
    controllerName: input.controllerName,
    dpoContactEmail: input.dpoContactEmail,
    dpiaCompletedAt: input.dpiaCompletedAt,
    activityCount: activities.length,
    activities,
  }

  return {
    ...core,
    ropaSha256: sha256Hex(canonicalJson(core)),
  }
}

export const GDPR_TRANSFER_MECHANISMS = [
  'eu_eea_only',
  'eu_adequacy_decision_art45',
  'eu_sccs_with_tia_art46',
  'binding_corporate_rules_art47',
  'none_unprotected',
] as const
export type GdprTransferMechanism = typeof GDPR_TRANSFER_MECHANISMS[number]

export interface GdprTransferAuditInput {
  processorName: string
  processingCountryIso2: string
  avvDpaSignedArt28: boolean
  tomsVerifiedArt32: boolean
  subprocessorListDisclosed: boolean
  transferMechanism: GdprTransferMechanism
  transferImpactAssessmentCompleted?: boolean
  handlesSpecialCategoryArt9?: boolean
}

const EEA_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
  'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO',
])

export function auditGdprProcessorTransfer(input: GdprTransferAuditInput) {
  const violations: string[] = []
  const warnings: string[] = []
  const country = input.processingCountryIso2.trim().toUpperCase()
  const inEea = EEA_COUNTRIES.has(country)

  if (!input.avvDpaSignedArt28)
    violations.push(`GDPR Art. 28(3): a signed Data Processing Agreement (AVV) with "${input.processorName}" is mandatory before sharing personal data.`)
  if (!input.tomsVerifiedArt32)
    violations.push(`GDPR Art. 28(1) & Art. 32: technical and organisational security measures (TOMs) of "${input.processorName}" must be verified and documented.`)
  if (!input.subprocessorListDisclosed)
    violations.push(`GDPR Art. 28(2): "${input.processorName}" must disclose its subprocessors and provide prior notice of changes.`)

  if (!inEea) {
    if (input.transferMechanism === 'eu_eea_only' || input.transferMechanism === 'none_unprotected') {
      violations.push(`GDPR Art. 44-46: transfer to non-EEA country "${country}" lacks a valid Chapter V transfer safeguard.`)
    }
    if (input.transferMechanism === 'eu_sccs_with_tia_art46' && input.transferImpactAssessmentCompleted !== true) {
      violations.push('GDPR Art. 46 / Schrems II (CJEU C-311/18): EU Standard Contractual Clauses (SCCs) require a completed Transfer Impact Assessment (TIA) and supplementary measures.')
    }
    if (input.handlesSpecialCategoryArt9) {
      warnings.push('Special category data (Art. 9) transferred outside the EEA requires end-to-end encryption with EU-held keys.')
    }
  }

  const core = {
    standard: 'GDPR-Art28-ChV-Audit-v1' as const,
    processorName: input.processorName.trim().slice(0, 120),
    processingCountryIso2: country,
    inEea,
    compliant: violations.length === 0,
    violations,
    warnings,
  }
  return {
    ...core,
    auditSha256: sha256Hex(canonicalJson(core)),
  }
}

// ---------------------------------------------------------------------------
// 4. GDPR Art. 12(3) / Art. 15-22 DSAR 1-Month SLA & Art. 18 Restriction Ledger
// ---------------------------------------------------------------------------

export const GDPR_DSAR_RIGHTS = [
  'access_art15',
  'rectification_art16',
  'erasure_art17',
  'restriction_art18',
  'portability_art20',
  'objection_art21',
  'automated_decision_review_art22',
] as const
export type GdprDsarRight = typeof GDPR_DSAR_RIGHTS[number]

export const GDPR_DSAR_STATUSES = ['open', 'identity_pending', 'fulfilled', 'partially_fulfilled_statutory_override', 'refused_unfounded'] as const
export type GdprDsarStatus = typeof GDPR_DSAR_STATUSES[number]

export interface GdprDsarRecord {
  requestId: string
  farmId: number
  subjectIdentifier: string
  rightType: GdprDsarRight
  receivedAt: string
  dueAt: string
  extendedTwoMonths: boolean
  extensionNoticeReason: string | null
  identityVerified: boolean
  processingRestrictedArt18: boolean
  status: GdprDsarStatus
  statutoryOverrideBasis: string | null
  completedAt: string | null
  recordedBy: string
  recordSha256: string
}

function addCalendarMonths(baseMs: number, months: number): string {
  const d = new Date(baseMs)
  d.setUTCMonth(d.getUTCMonth() + months)
  return d.toISOString()
}

export function recordGdprDsar(input: {
  farmId: number
  subjectIdentifier: string
  rightType: GdprDsarRight
  receivedAtIso?: string
  identityVerified: boolean
  extendedTwoMonths?: boolean
  extensionNoticeReason?: string
  recordedBy: string
  now?: Date
}): GdprDsarRecord {
  const now = input.now ?? new Date()
  const receivedMs = input.receivedAtIso ? Date.parse(input.receivedAtIso) : now.getTime()
  if (!Number.isFinite(receivedMs) || receivedMs > now.getTime())
    throw new RangeError('DSAR received timestamp must be a valid ISO timestamp not in the future.')
  const subjectIdentifier = input.subjectIdentifier.trim().slice(0, 160)
  if (subjectIdentifier.length < 3)
    throw new RangeError('Provide a subject identifier (>= 3 chars).')
  if (input.extendedTwoMonths && !String(input.extensionNoticeReason ?? '').trim())
    throw new RangeError('GDPR Art. 12(3): extending the 1-month deadline by up to 2 months requires documenting the complexity/volume reason.')

  const requestId = `DSAR-${randomBytes(5).toString('hex').toUpperCase()}`
  const dueAt = addCalendarMonths(receivedMs, input.extendedTwoMonths ? 3 : 1)
  const core = {
    requestId,
    farmId: input.farmId,
    subjectIdentifier,
    rightType: input.rightType,
    receivedAt: new Date(receivedMs).toISOString(),
    dueAt,
    extendedTwoMonths: Boolean(input.extendedTwoMonths),
    extensionNoticeReason: input.extendedTwoMonths ? String(input.extensionNoticeReason).trim().slice(0, 500) : null,
    identityVerified: input.identityVerified,
    processingRestrictedArt18: input.rightType === 'restriction_art18' || input.rightType === 'objection_art21',
    status: (input.identityVerified ? 'open' : 'identity_pending') as GdprDsarStatus,
    statutoryOverrideBasis: null,
    completedAt: null,
    recordedBy: input.recordedBy.trim().slice(0, 120),
  }
  const record: GdprDsarRecord = {
    ...core,
    recordSha256: sha256Hex(canonicalJson(core)),
  }
  opsKvSet(NS_GDPR_DSAR, `${input.farmId}:${requestId}`, record, null)
  recordHoldingAudit(input.farmId, {
    actor: record.recordedBy,
    action: 'gdpr.dsar_recorded',
    target: requestId,
    outcome: 'allow',
    metadata: { rightType: record.rightType, dueAt: record.dueAt, processingRestrictedArt18: record.processingRestrictedArt18 },
  })
  return record
}

export function updateGdprDsar(input: {
  farmId: number
  requestId: string
  status: GdprDsarStatus
  identityVerified?: boolean
  processingRestrictedArt18?: boolean
  statutoryOverrideBasis?: string
  actor: string
  now?: Date
}): GdprDsarRecord | null {
  const now = input.now ?? new Date()
  const key = `${input.farmId}:${input.requestId.trim()}`
  const updated = opsKvTransaction(() => {
    const existing = opsKvGet<GdprDsarRecord>(NS_GDPR_DSAR, key, now.getTime(), true)
    if (!existing)
      return null
    if (input.status === 'partially_fulfilled_statutory_override' && !String(input.statutoryOverrideBasis ?? '').trim())
      throw new RangeError('GDPR Art. 17(3): partial fulfillment with statutory retention override requires naming the legal basis.')
    const terminal = input.status === 'fulfilled' || input.status === 'partially_fulfilled_statutory_override' || input.status === 'refused_unfounded'
    const { recordSha256: _old, ...rest } = existing
    const nextCore = {
      ...rest,
      status: input.status,
      identityVerified: input.identityVerified ?? existing.identityVerified,
      processingRestrictedArt18: input.processingRestrictedArt18 ?? (terminal && existing.rightType !== 'restriction_art18' ? false : existing.processingRestrictedArt18),
      statutoryOverrideBasis: input.statutoryOverrideBasis?.trim().slice(0, 400) || existing.statutoryOverrideBasis,
      completedAt: terminal ? (existing.completedAt ?? now.toISOString()) : null,
    }
    const next: GdprDsarRecord = { ...nextCore, recordSha256: sha256Hex(canonicalJson(nextCore)) }
    opsKvSet(NS_GDPR_DSAR, key, next, null)
    return next
  })
  if (updated) {
    recordHoldingAudit(input.farmId, {
      actor: input.actor,
      action: 'gdpr.dsar_updated',
      target: updated.requestId,
      outcome: 'allow',
      metadata: { status: updated.status, processingRestrictedArt18: updated.processingRestrictedArt18 },
    })
  }
  return updated
}

export function listGdprDsars(farmId: number, now = new Date()): Array<GdprDsarRecord & { overdue: boolean, daysUntilDue: number | null }> {
  const nowMs = now.getTime()
  return opsKvList<GdprDsarRecord>(NS_GDPR_DSAR, nowMs, true, `${farmId}:`)
    .map((row) => {
      const r = row.value
      const open = r.status === 'open' || r.status === 'identity_pending'
      const dueMs = Date.parse(r.dueAt)
      const daysUntilDue = open && Number.isFinite(dueMs) ? Number(((dueMs - nowMs) / 86_400_000).toFixed(1)) : null
      const overdue = open && Number.isFinite(dueMs) && dueMs < nowMs
      return { ...r, overdue, daysUntilDue }
    })
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.requestId.localeCompare(a.requestId))
}

export function isSubjectProcessingRestricted(farmId: number, subjectIdentifier: string): boolean {
  const needle = subjectIdentifier.trim().toLowerCase()
  return listGdprDsars(farmId).some(r => r.processingRestrictedArt18 && r.subjectIdentifier.toLowerCase() === needle)
}

export function summarizeGdprDsars(farmId: number, now = new Date()) {
  const items = listGdprDsars(farmId, now)
  return {
    total: items.length,
    openCount: items.filter(i => i.status === 'open' || i.status === 'identity_pending').length,
    overdueCount: items.filter(i => i.overdue).length,
    activeArt18Restrictions: items.filter(i => i.processingRestrictedArt18).length,
  }
}
