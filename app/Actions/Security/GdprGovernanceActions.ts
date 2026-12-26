import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, bodyOrForm, defineAssessment, maybe, need, parseAssessmentInput, publishOperations } from '../../Support/assessment'
import { OPERATOR } from '../../Support/content/operator'
import { normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { evaluateGdprAiActInterface } from '../../Support/security/gdpr-ai-act-interface'
import { evaluateGdprConsentAndArt22 } from '../../Support/security/gdpr-consent-art22'
import { evaluateEuDataActCompliance } from '../../Support/security/gdpr-eu-data-act'
import { buildBdsgSection4Signage, evaluateEmployeePrivacyCompliance, evaluateGdprDpoDuty, evaluateGdprLia, renderBdsgSection4SignageHtml } from '../../Support/security/gdpr-extended'
import {
  auditGdprProcessorTransfer,
  buildHoldingGdprRopa,
  evaluateGdprDpia,
  GDPR_BREACH_DATA_CATEGORIES,
  GDPR_BREACH_IMPACTS,
  GDPR_DSAR_RIGHTS,
  GDPR_DSAR_STATUSES,
  GDPR_TRANSFER_MECHANISMS,
  listGdprBreaches,
  listGdprDsars,
  markGdprBreachNotified,
  recordGdprBreach,
  recordGdprDsar,
  summarizeGdprBreaches,
  summarizeGdprDsars,
  updateGdprDsar,
} from '../../Support/security/gdpr-governance'
import { DATASET_PURPOSES, evaluateGdprMinimization } from '../../Support/security/gdpr-minimization'
import { evaluateNis2AndGdprIncident } from '../../Support/security/gdpr-nis2-incident'
import { evaluateRetentionAndLegalHold, RETENTION_RECORD_CLASSES } from '../../Support/security/gdpr-retention-legal-hold'
import { evaluateGdprSubprocessorChain } from '../../Support/security/gdpr-subprocessor-chain'
import { evaluateTdddgAndPrivacyNotice } from '../../Support/security/gdpr-tdddg-cookies'
import { evaluateGdprTomsAndArt26 } from '../../Support/security/gdpr-toms-art26'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { securityOverviewFor } from '../../Support/security/incidents'
import { enteredTime } from '../../Support/local-time'
import { requireScopedHolding } from '../../Support/session'

const breachCreateFields = {
  title: need.string({ maxLength: 180 }),
  discoveredAtIso: need.timestamp(),
  becameAwareAtIso: maybe.timestamp(),
  affectedDataCategories: need.array(need.oneOf(GDPR_BREACH_DATA_CATEGORIES), { minItems: 1, maxItems: 10 }),
  impacts: need.array(need.oneOf(GDPR_BREACH_IMPACTS), { minItems: 1, maxItems: 3 }),
  estimatedAffectedSubjects: need.integer({ min: 0, max: 10_000_000 }),
  dataEncryptedWithUncompromisedKey: need.boolean(),
  containmentActions: need.string({ maxLength: 1200 }),
}

const breachNotifyFields = {
  breachId: need.string({ maxLength: 64 }),
  authorityReference: maybe.string({ maxLength: 120 }),
  lateNotificationReason: maybe.string({ maxLength: 500 }),
  subjectsNotified: maybe.boolean(),
}

export const GdprBreachListAction = new Action({
  name: 'GdprBreachListAction',
  description: 'List GDPR Art. 33/34 personal data breaches and 72-hour supervisory authority notification status',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-gdpr-breaches-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({
      ok: true,
      data: {
        summary: summarizeGdprBreaches(scoped.farmId),
        breaches: listGdprBreaches(scoped.farmId),
      },
    }, { headers: scoped.headers })
  },
})

publishOperations('/api/security/gdpr/breaches', 'operation', { record: breachCreateFields, mark_notified: breachNotifyFields })

export const GdprBreachManageAction = new Action({
  name: 'GdprBreachManageAction',
  description: 'Record a GDPR Art. 33/34 personal data breach (72h deadline triage) or log supervisory/subject notification',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-gdpr-breaches-write', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const htmlMode = wantsHtml(request)
    const rawBody = bodyOrForm(request, {
      operation: 'operation',
      title: 'title',
      discoveredAtIso: 'discovered_at_iso',
      becameAwareAtIso: 'became_aware_at_iso',
      affectedDataCategories: 'affected_data_categories',
      impacts: 'impacts',
      estimatedAffectedSubjects: 'estimated_affected_subjects',
      dataEncryptedWithUncompromisedKey: 'data_encrypted_with_uncompromised_key',
      containmentActions: 'containment_actions',
      breachId: 'breach_id',
      authorityReference: 'authority_reference',
      lateNotificationReason: 'late_notification_reason',
      subjectsNotified: 'subjects_notified',
    })
    const body = {
      ...rawBody,
      discoveredAtIso: enteredTime(rawBody.discoveredAtIso),
      ...(typeof rawBody.affectedDataCategories === 'string' ? { affectedDataCategories: [rawBody.affectedDataCategories] } : {}),
      ...(typeof rawBody.impacts === 'string' ? { impacts: [rawBody.impacts] } : {}),
    }
    const op = parseAssessmentInput({ operation: maybe.oneOf(['record', 'mark_notified']) }, body)
    if (!op.ok)
      return htmlMode ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_breach`, request) : assessmentRefusal(op, scoped.headers)
    const actor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))

    if (op.input.operation === 'mark_notified') {
      const parsed = parseAssessmentInput(breachNotifyFields, body)
      if (!parsed.ok)
        return htmlMode ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_breach`, request) : assessmentRefusal(parsed, scoped.headers)
      try {
        const updated = markGdprBreachNotified({ ...parsed.input, farmId: scoped.farmId, actor })
        if (!updated) {
          if (htmlMode)
            return seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_breach`, request)
          return openFarmProblemResponse({
            status: 404,
            code: 'gdpr_breach_not_found',
            title: 'GDPR breach record not found',
            detail: `No GDPR breach "${parsed.input.breachId}" exists on this holding.`,
          })
        }
        recordHoldingAudit(scoped.farmId, {
          actor,
          action: 'security.gdpr_breach.mark_notified',
          target: `breach:${updated.breachId}`,
          metadata: { authorityReference: updated.authorityReference, subjectsNotifiedAt: updated.subjectsNotifiedAt },
        })
        return htmlMode
          ? seeOther(`/dashboard/security?farm=${scoped.farmId}&ok=gdpr_breach_updated`, request)
          : Response.json({ ok: true, data: updated }, { headers: scoped.headers })
      }
      catch (error) {
        return htmlMode
          ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_breach`, request)
          : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to update GDPR breach.' }, scoped.headers)
      }
    }

    const parsed = parseAssessmentInput(breachCreateFields, body)
    if (!parsed.ok)
      return htmlMode ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_breach`, request) : assessmentRefusal(parsed, scoped.headers)
    try {
      const record = recordGdprBreach({ ...parsed.input, farmId: scoped.farmId, recordedBy: actor })
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.gdpr_breach.record',
        target: `breach:${record.breachId}`,
        metadata: { triageOutcome: record.triageOutcome, authorityDeadlineAt: record.authorityDeadlineAt },
      })
      return htmlMode
        ? seeOther(`/dashboard/security?farm=${scoped.farmId}&ok=gdpr_breach_recorded`, request)
        : Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
    }
    catch (error) {
      return htmlMode
        ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_breach`, request)
        : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to record GDPR breach.' }, scoped.headers)
    }
  },
})

export const GdprDpiaAction = defineAssessment({
  name: 'GdprDpiaAction',
  description: 'Evaluate GDPR Art. 35/36 Data Protection Impact Assessment (DPIA) and BDSG §4 TOMs for aerial/perimeter sensors',
  path: '/api/security/gdpr/dpia',
  limit: 'security-gdpr-dpia',
  fields: {
    activityName: need.string({ maxLength: 160 }),
    systematicMonitoringOfPublicOrPerimeter: need.boolean(),
    aerialOpticalOrThermalCapture: need.boolean(),
    automatedAiClassificationUsed: need.boolean(),
    vulnerableSubjectsPossible: need.boolean(),
    geofencePropertyClippingEnabled: need.boolean(),
    hardwarePrivacyMasksVerified: need.boolean(),
    exifMetadataStrippingEnabled: need.boolean(),
    autoPurgeRetentionHours: need.number({ min: 0, max: 8760 }),
    bdsgSection4SignagePosted: need.boolean(),
    encryptionAtRestAndTransitVerified: need.boolean(),
    dpoConsulted: need.boolean(),
    humanOversightForAlertsVerified: need.boolean(),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluateGdprDpia,
})

export const GdprRopaAction = new Action({
  name: 'GdprRopaAction',
  description: 'Export the holding GDPR Art. 30 Record of Processing Activities (RoPA) sealed with SHA-256',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-gdpr-ropa', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    const overview = await securityOverviewFor(scoped.farmId)
    const farmName = scoped.farmName ?? `Holding #${scoped.farmId}`
    const ropa = buildHoldingGdprRopa({
      farmId: scoped.farmId,
      farmName,
      controllerName: farmName,
      dpoContactEmail: OPERATOR.dataProtection?.email ?? OPERATOR.email,
      securityRetentionHours: overview.zone.retentionHours,
      dpiaCompletedAt: overview.permit.dpiaCompletedAt,
    })
    return Response.json({ ok: true, data: ropa }, { headers: scoped.headers })
  },
})

export const GdprTransferAuditAction = defineAssessment({
  name: 'GdprTransferAuditAction',
  description: 'Audit GDPR Art. 28 Data Processing Agreement (AVV), Art. 32 TOMs, and Chapter V international transfer safeguards',
  path: '/api/security/gdpr/transfer-audit',
  limit: 'security-gdpr-transfer-audit',
  fields: {
    processorName: need.string({ maxLength: 120 }),
    processingCountryIso2: need.string({ maxLength: 2 }),
    avvDpaSignedArt28: need.boolean(),
    tomsVerifiedArt32: need.boolean(),
    subprocessorListDisclosed: need.boolean(),
    transferMechanism: need.oneOf(GDPR_TRANSFER_MECHANISMS),
    transferImpactAssessmentCompleted: maybe.boolean(),
    handlesSpecialCategoryArt9: maybe.boolean(),
  },
  evaluate: auditGdprProcessorTransfer,
})

const dsarCreateFields = {
  subjectIdentifier: need.string({ maxLength: 160 }),
  rightType: need.oneOf(GDPR_DSAR_RIGHTS),
  receivedAtIso: maybe.timestamp(),
  identityVerified: need.boolean(),
  extendedTwoMonths: maybe.boolean(),
  extensionNoticeReason: maybe.string({ maxLength: 500 }),
}

const dsarUpdateFields = {
  requestId: need.string({ maxLength: 64 }),
  status: need.oneOf(GDPR_DSAR_STATUSES),
  identityVerified: maybe.boolean(),
  processingRestrictedArt18: maybe.boolean(),
  statutoryOverrideBasis: maybe.string({ maxLength: 400 }),
}

export const GdprDsarListAction = new Action({
  name: 'GdprDsarListAction',
  description: 'List GDPR Art. 12(3) / Art. 15-22 data subject rights requests, 1-month SLAs, and Art. 18 processing restrictions',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-gdpr-dsar-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({
      ok: true,
      data: {
        summary: summarizeGdprDsars(scoped.farmId),
        requests: listGdprDsars(scoped.farmId),
      },
    }, { headers: scoped.headers })
  },
})

publishOperations('/api/security/gdpr/dsar', 'operation', { record: dsarCreateFields, update: dsarUpdateFields })

export const GdprDsarManageAction = new Action({
  name: 'GdprDsarManageAction',
  description: 'Record or update a GDPR Art. 15-22 data subject rights request (DSAR) and Art. 18 processing restriction state',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-gdpr-dsar-write', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const htmlMode = wantsHtml(request)
    const entered = bodyOrForm(request, {
      operation: 'operation',
      subjectIdentifier: 'subject_identifier',
      rightType: 'right_type',
      receivedAtIso: 'received_at_iso',
      identityVerified: 'identity_verified',
      extendedTwoMonths: 'extended_two_months',
      extensionNoticeReason: 'extension_notice_reason',
      requestId: 'request_id',
      status: 'status',
      processingRestrictedArt18: 'processing_restricted_art18',
      statutoryOverrideBasis: 'statutory_override_basis',
    })
    const body = { ...entered, receivedAtIso: enteredTime(entered.receivedAtIso) }
    const op = parseAssessmentInput({ operation: maybe.oneOf(['record', 'update']) }, body)
    if (!op.ok)
      return htmlMode ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_dsar`, request) : assessmentRefusal(op, scoped.headers)
    const actor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))

    if (op.input.operation === 'update') {
      const parsed = parseAssessmentInput(dsarUpdateFields, body)
      if (!parsed.ok)
        return htmlMode ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_dsar`, request) : assessmentRefusal(parsed, scoped.headers)
      try {
        const updated = updateGdprDsar({ ...parsed.input, farmId: scoped.farmId, actor })
        if (!updated) {
          if (htmlMode)
            return seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_dsar`, request)
          return openFarmProblemResponse({
            status: 404,
            code: 'gdpr_dsar_not_found',
            title: 'GDPR DSAR request not found',
            detail: `No DSAR "${parsed.input.requestId}" exists on this holding.`,
          })
        }
        recordHoldingAudit(scoped.farmId, {
          actor,
          action: 'security.gdpr_dsar.update',
          target: `dsar:${updated.requestId}`,
          metadata: { status: updated.status, processingRestrictedArt18: updated.processingRestrictedArt18 },
        })
        return htmlMode
          ? seeOther(`/dashboard/security?farm=${scoped.farmId}&ok=gdpr_dsar_updated`, request)
          : Response.json({ ok: true, data: updated }, { headers: scoped.headers })
      }
      catch (error) {
        return htmlMode
          ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_dsar`, request)
          : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to update DSAR.' }, scoped.headers)
      }
    }

    const parsed = parseAssessmentInput(dsarCreateFields, body)
    if (!parsed.ok)
      return htmlMode ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_dsar`, request) : assessmentRefusal(parsed, scoped.headers)
    try {
      const record = recordGdprDsar({ ...parsed.input, farmId: scoped.farmId, recordedBy: actor })
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.gdpr_dsar.record',
        target: `dsar:${record.requestId}`,
        metadata: { rightType: record.rightType, dueAt: record.dueAt, processingRestrictedArt18: record.processingRestrictedArt18 },
      })
      return htmlMode
        ? seeOther(`/dashboard/security?farm=${scoped.farmId}&ok=gdpr_dsar_recorded`, request)
        : Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
    }
    catch (error) {
      return htmlMode
        ? seeOther(`/dashboard/security?farm=${scoped.farmId}&e=gdpr_dsar`, request)
        : assessmentRefusal({ error: error instanceof Error ? error.message : 'Unable to record DSAR.' }, scoped.headers)
    }
  },
})

export const GdprLiaAction = defineAssessment({
  name: 'GdprLiaAction',
  description: 'Evaluate GDPR Art. 6(1)(f) 3-step Legitimate Interest Assessment (purpose, necessity, balancing) for farm monitoring',
  path: '/api/security/gdpr/lia',
  limit: 'security-gdpr-lia',
  fields: {
    processingActivity: need.string({ maxLength: 160 }),
    legitimateInterestStated: need.string({ maxLength: 500 }),
    lessIntrusiveAlternativeEvaluated: need.boolean(),
    dataMinimisationApplied: need.boolean(),
    withinReasonableExpectations: need.boolean(),
    affectsVulnerableOrPublicPassersBy: need.boolean(),
    hardwareMasksAndShortRetentionApplied: need.boolean(),
    transparencySignagePostedArt13: need.boolean(),
    rightToObjectMechanismArt21Ready: need.boolean(),
  },
  evaluate: evaluateGdprLia,
})

export const GdprDpoCheckAction = defineAssessment({
  name: 'GdprDpoCheckAction',
  description: 'Evaluate GDPR Art. 37-38 & German BDSG §38 mandatory Data Protection Officer (DPO) designation and conflict-of-interest rules',
  path: '/api/security/gdpr/dpo-check',
  limit: 'security-gdpr-dpo-check',
  fields: {
    staffAutomatedPersonalDataCount: need.integer({ min: 0, max: 100_000 }),
    dpiaRequiredActivityActive: need.boolean(),
    largeScaleSystematicMonitoringOrArt9: need.boolean(),
    dpoDesignated: need.boolean(),
    dpoIsOwnerManagingDirectorOrItHead: maybe.boolean(),
    dpoContactPublishedArt37_7: maybe.boolean(),
    dpoNotifiedToSupervisoryAuthority: maybe.boolean(),
  },
  evaluate: evaluateGdprDpoDuty,
})

export const GdprEmployeePrivacyAction = defineAssessment({
  name: 'GdprEmployeePrivacyAction',
  description: 'Audit GDPR Art. 88, German BDSG §26, and BetrVG §87(1) Nr. 6 employee & seasonal-worker privacy and anti-surveillance safeguards',
  path: '/api/security/gdpr/employee-privacy',
  limit: 'security-gdpr-employee-privacy',
  fields: {
    covertEmployeeMonitoringUsed: need.boolean(),
    continuousLocationPerformanceProfiling: need.boolean(),
    preShiftPrivacyNoticeProvided: need.boolean(),
    mandatoryBiometricClockWithoutAlternative: need.boolean(),
    worksCouncilPresent: need.boolean(),
    worksCouncilAgreementBetrVG87Signed: maybe.boolean(),
    workerLocationLogRetentionDays: need.number({ min: 0, max: 3650 }),
  },
  evaluate: evaluateEmployeePrivacyCompliance,
})

export const GdprSignageAction = new Action({
  name: 'GdprSignageAction',
  description: 'Generate ready-to-post multi-lingual (de/en/nl) BDSG §4(2) / GDPR Art. 13 layered entrance signage from live holding security posture',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-gdpr-signage', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    const overview = await securityOverviewFor(scoped.farmId)
    const rawLocale = String(request.get('locale') ?? 'de').trim().toLowerCase()
    const locale = (rawLocale === 'en' || rawLocale === 'nl' ? rawLocale : 'de') as 'de' | 'en' | 'nl'
    const farmName = scoped.farmName ?? `Holding #${scoped.farmId}`
    const baseUrl = normalizedAppUrl(env.APP_URL)
    const signage = buildBdsgSection4Signage({
      farmId: scoped.farmId,
      controllerName: farmName,
      dpoContactEmail: OPERATOR.dataProtection?.email ?? OPERATOR.email,
      retentionHours: overview.zone.retentionHours,
      zoneDigestSha256: overview.zone.zoneDigestSha256,
      privacyMaskCount: overview.zone.privacyMaskCount,
      dpiaCompletedAt: overview.permit.dpiaCompletedAt,
      privacyPolicyUrl: `${baseUrl.replace(/\/$/, '')}/${locale === 'en' ? 'privacy' : `${locale}/privacy`}`,
      locale,
    })
    const format = String(request.get('format') ?? 'json').trim().toLowerCase()
    if (format === 'html') {
      return new Response(renderBdsgSection4SignageHtml(signage), {
        status: 200,
        headers: {
          ...scoped.headers,
          'Content-Type': 'text/html; charset=utf-8',
          'X-Signage-Sha256': signage.signageSha256,
        },
      })
    }
    return Response.json({ ok: true, data: signage }, { headers: scoped.headers })
  },
})

export const GdprMinimizationAction = defineAssessment({
  name: 'GdprMinimizationAction',
  description: 'Audit dataset fields, optical imagery redaction, Art. 9 exclusion, WP216 k-anonymity/pseudonymization, and Art. 5(1)(e) retention limits',
  path: '/api/security/gdpr/minimization-audit',
  limit: 'security-gdpr-minimization',
  fields: {
    datasetName: need.string({ maxLength: 120 }),
    purpose: need.oneOf(DATASET_PURPOSES),
    fieldNames: need.array(need.string({ maxLength: 80 }), { minItems: 1, maxItems: 200 }),
    containsOpticalImagery: need.boolean(),
    bystanderFaceAndPlateBlurringApplied: maybe.boolean(),
    exifMetadataStripped: maybe.boolean(),
    containsSpecialCategoryArt9: need.boolean(),
    pseudonymizationKeySeparated: need.boolean(),
    kAnonymityMinGroupSize: maybe.integer({ min: 0, max: 100_000 }),
    retentionDays: need.integer({ min: 0, max: 36_500 }),
    statutoryRetentionBasis: maybe.string({ maxLength: 240 }),
  },
  evaluate: evaluateGdprMinimization,
})

export const GdprConsentArt22Action = defineAssessment({
  name: 'GdprConsentArt22Action',
  description: 'Audit GDPR Art. 7/8 consent validity (granular, unbundled, withdrawal parity, age >= 16) and Art. 22 automated decision-making human-in-the-loop safeguards',
  path: '/api/security/gdpr/consent-art22-audit',
  limit: 'security-gdpr-consent-art22',
  fields: {
    workflowName: need.string({ maxLength: 120 }),
    reliesOnConsent: need.boolean(),
    consentGranularAndUnbundled: maybe.boolean(),
    preTickedBoxesAbsent: maybe.boolean(),
    withdrawalAsEasyAsOptIn: maybe.boolean(),
    proofOfConsentVersionLogged: maybe.boolean(),
    dataSubjectMinAgeYears: maybe.integer({ min: 0, max: 120 }),
    automatedDecisionSignificantEffect: need.boolean(),
    meaningfulHumanReviewBeforeEffect: maybe.boolean(),
    art22ExceptionGround: maybe.oneOf(['none', 'explicit_consent', 'contract_necessity', 'union_or_member_state_law'] as const),
    rightToContestAndHumanInterventionReady: maybe.boolean(),
    meaningfulLogicInformationDisclosedArt13: maybe.boolean(),
  },
  evaluate: evaluateGdprConsentAndArt22,
})

export const GdprTomsArt26Action = defineAssessment({
  name: 'GdprTomsArt26Action',
  description: 'Audit GDPR Art. 32 Technical & Organisational Measures (encryption, MFA, RBAC, 90-day restore drill, patch SLA) and Art. 26 joint-controllership arrangements',
  path: '/api/security/gdpr/toms-art26-audit',
  limit: 'security-gdpr-toms-art26',
  fields: {
    systemOrArrangementName: need.string({ maxLength: 120 }),
    encryptionAtRestVerified: need.boolean(),
    tls13InTransitVerified: need.boolean(),
    mfaOrPasskeyOnPrivilegedAccounts: need.boolean(),
    rbacLeastPrivilegeScoped: need.boolean(),
    daysSinceLastBackupRestoreTest: need.number({ min: 0, max: 3650 }),
    criticalPatchSlaDays: need.number({ min: 0, max: 365 }),
    daysSinceLastSecurityOrResilienceAudit: need.number({ min: 0, max: 3650 }),
    isJointControllership: need.boolean(),
    art26ArrangementSigned: maybe.boolean(),
    art26EssenceMadeAvailableToSubjects: maybe.boolean(),
    singleDsarContactPointDesignated: maybe.boolean(),
  },
  evaluate: evaluateGdprTomsAndArt26,
})

export const GdprTdddgCookieAuditAction = defineAssessment({
  name: 'GdprTdddgCookieAuditAction',
  description: 'Audit German TDDDG §25 / ePrivacy cookie & terminal-storage consent plus GDPR Art. 13/14 privacy notice completeness',
  path: '/api/security/gdpr/tdddg-cookie-audit',
  limit: 'security-gdpr-tdddg-cookie',
  fields: {
    surfaceName: need.string({ maxLength: 120 }),
    nonEssentialStorageOrThirdPartyLoadedBeforeConsent: need.boolean(),
    onlyStrictlyNecessaryWithoutConsent: need.boolean(),
    consentBannerShown: need.boolean(),
    layer1EqualRejectButtonPresent: maybe.boolean(),
    controllerIdentityAndDpoDisclosed: need.boolean(),
    allPurposesAndArt6BasesDisclosed: need.boolean(),
    recipientsAndChapterVTransfersDisclosed: need.boolean(),
    retentionPeriodsDisclosed: need.boolean(),
    allEightRightsAndArt77ComplaintDisclosed: need.boolean(),
    indirectCollectionArt14Present: need.boolean(),
    art14NoticeProvidedWithin30Days: maybe.boolean(),
  },
  evaluate: evaluateTdddgAndPrivacyNotice,
})

export const GdprAiActInterfaceAction = defineAssessment({
  name: 'GdprAiActInterfaceAction',
  description: 'Audit EU AI Act (Reg. (EU) 2024/1689) Art. 5 prohibited practices, Annex I safety-component high-risk duties, Art. 12/14/26(7) safeguards, and Art. 50 transparency',
  path: '/api/security/gdpr/ai-act-interface-audit',
  limit: 'security-gdpr-ai-act-interface',
  fields: {
    systemName: need.string({ maxLength: 120 }),
    workplaceEmotionRecognitionUsed: need.boolean(),
    untargetedFacialScrapingUsed: need.boolean(),
    realTimePublicBiometricIdUsed: need.boolean(),
    isSafetyComponentInMachineryOrUas: need.boolean(),
    automaticEventLoggingAtLeast6Months: need.boolean(),
    humanOversightAndPhysicalStopVerified: need.boolean(),
    workersNotifiedPriorToDeploymentArt26_7: need.boolean(),
    trainingDataBiasAndQualityAuditedArt10: need.boolean(),
    userFacingAiOrSyntheticMedia: need.boolean(),
    aiDisclosureLabelVisibleArt50: maybe.boolean(),
  },
  evaluate: evaluateGdprAiActInterface,
})

export const GdprEuDataActAction = defineAssessment({
  name: 'GdprEuDataActAction',
  description: 'Audit EU Data Act (Reg. (EU) 2023/2854) connected farm machinery telemetry access by design, third-party portability, GDPR Art. 4(12) primacy, and cloud switching',
  path: '/api/security/gdpr/eu-data-act-audit',
  limit: 'security-gdpr-eu-data-act',
  fields: {
    deviceOrServiceName: need.string({ maxLength: 120 }),
    machineReadableAccessByDesign: need.boolean(),
    freeUserAccessProvided: need.boolean(),
    containsPersonalData: need.boolean(),
    gdprArt6BasisVerifiedForMixedData: maybe.boolean(),
    thirdPartyPortabilityEnabled: need.boolean(),
    cloudSwitchingNoticeDays: need.number({ min: 0, max: 3650 }),
    cloudSwitchingTransitionDays: need.number({ min: 0, max: 3650 }),
    switchingExitFeeCharged: need.boolean(),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluateEuDataActCompliance,
})

export const GdprNis2IncidentAction = defineAssessment({
  name: 'GdprNis2IncidentAction',
  description: 'Audit EU NIS2 (Dir. (EU) 2022/2555) & German BSIG 24 h / 72 h / 30 d food-supply cyber incident reporting and parallel GDPR Art. 33 personal-data breach duties',
  path: '/api/security/gdpr/nis2-incident-audit',
  limit: 'security-gdpr-nis2-incident',
  fields: {
    entityName: need.string({ maxLength: 120 }),
    employeeCount: need.integer({ min: 0, max: 1_000_000 }),
    annualTurnoverEur: need.number({ min: 0, max: 1_000_000_000_000 }),
    isFoodProductionOrSupplyChainEntity: need.boolean(),
    significantIncidentActive: need.boolean(),
    hoursSinceIncidentAwareness: maybe.number({ min: 0, max: 100_000 }),
    bsi24hEarlyWarningSubmitted: maybe.boolean(),
    bsi72hIncidentAssessmentSubmitted: maybe.boolean(),
    bsi30dFinalReportSubmitted: maybe.boolean(),
    personalDataAlsoCompromised: need.boolean(),
    gdprArt33SupervisoryNoticeSubmitted: maybe.boolean(),
    mfaAndImmutableBackupsVerified: need.boolean(),
    supplyChainVendorRiskAssessed: need.boolean(),
  },
  evaluate: evaluateNis2AndGdprIncident,
})

export const GdprSubprocessorChainAction = defineAssessment({
  name: 'GdprSubprocessorChainAction',
  description: 'Audit GDPR Art. 28(2)/(3)(g)/(4) multi-tier subprocessor authorisation, change-notice right to object, flow-down AVVs, and Chapter V residency',
  path: '/api/security/gdpr/subprocessor-chain-audit',
  limit: 'security-gdpr-subprocessor-chain',
  fields: {
    primaryProcessorName: need.string({ maxLength: 120 }),
    writtenAuthorisationType: need.oneOf(['none', 'specific_prior', 'general_with_objection_right'] as const),
    changeNoticeWindowDays: need.integer({ min: 0, max: 365 }),
    primaryProcessorRetainsFullLiabilityArt28_4: need.boolean(),
    endOfContractDeletionOrReturnCommittedArt28_3g: need.boolean(),
    subprocessors: need.array(need.object({
      name: need.string({ maxLength: 100 }),
      tier: need.integer({ min: 1, max: 10 }),
      countryIso2: need.string({ maxLength: 8 }),
      flowDownAvvSignedArt28_4: need.boolean(),
      chapterVSafeguardValidIfNonEea: need.boolean(),
    }), { maxItems: 64 }),
  },
  evaluate: evaluateGdprSubprocessorChain,
})

export const GdprRetentionLegalHoldAction = defineAssessment({
  name: 'GdprRetentionLegalHoldAction',
  description: 'Resolve GDPR Art. 5(1)(e) / Art. 17(3)(b)/(e) retention & Legal-Hold proportionality conflicts across BDSG §4, PflSchG, DüV, TAMG, and AO §147/GoBD',
  path: '/api/security/gdpr/retention-legal-hold-audit',
  limit: 'security-gdpr-retention-legal-hold',
  fields: {
    recordClass: need.oneOf(RETENTION_RECORD_CLASSES),
    configuredRetentionDays: need.integer({ min: 0, max: 36_500 }),
    legalHoldActive: need.boolean(),
    legalHoldCaseRef: maybe.string({ maxLength: 120 }),
    underlyingProceedingClosed: maybe.boolean(),
    erasureRequestReceived: need.boolean(),
    restrictedToArchiveOnlyDuringOverride: need.boolean(),
  },
  evaluate: evaluateRetentionAndLegalHold,
})
