import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, jsonBodyOf, maybe, need, parseAssessmentInput, publishOperations, publishRequest } from '../../Support/assessment'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { AI_ACT_DOMAINS, AI_ACT_RISK_TIERS, listHoldingAiDecisions, recordAiActDecision, reviewAiActDecision, summarizeAiActGovernance } from '../../Support/security/ai-act-ledger'
import { recordHoldingConsent, verifyHoldingConsentState } from '../../Support/security/consent-siem'
import { MAX_BENCHMARK_BUCKETS, protectCooperativeBenchmarks } from '../../Support/security/coop-privacy'
import { listEdgeDevices } from '../../Support/security/edge-enrollment'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { verifyHoldingAuditChain } from '../../Support/security/holding-audit'
import { evaluateInsuranceActuarialPosture } from '../../Support/security/insurance-actuarial'
import { requireScopedHolding } from '../../Support/session'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

export const AiActDecisionListAction = new Action({
  name: 'AiActDecisionListAction',
  description: 'Inspect EU AI Act (Reg. 2024/1689) decision audit ledger and HITL compliance summary',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-ai-act-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({
      ok: true,
      data: {
        summary: summarizeAiActGovernance(scoped.farmId),
        decisions: listHoldingAiDecisions(scoped.farmId, 50, Number(request.get('offset') ?? 0)),
      },
    }, { headers: scoped.headers })
  },
})

const aiReviewFields = {
  decisionId: need.string(),
  verdict: need.oneOf(['approved', 'overridden']),
  note: maybe.string({ maxLength: 2000 }),
}

const aiDecisionFields = {
  domain: need.oneOf(AI_ACT_DOMAINS),
  riskTier: need.oneOf(AI_ACT_RISK_TIERS),
  modelId: need.string(),
  modelVersion: need.string(),
  recommendation: need.string({ maxLength: 2000 }),
  inputFeatures: need.json('The model inputs, as an object with at least one entry'),
  // Without a readable confidence and sensor age the ledger falls back to manual control.
  confidence: maybe.json('0 to 1'),
  sensorAgeMinutes: maybe.json('Minutes, 0 or more'),
}

publishOperations('/api/security/ai-act', 'operation', { record: aiDecisionFields, review: aiReviewFields })

export const AiActDecisionRecordAction = new Action({
  name: 'AiActDecisionRecordAction',
  description: 'Log an automated AI decision with confidence/sensor-age guard or record human-in-the-loop sign-off',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-ai-act-write', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['record', 'review']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    const authActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    if (asked.input.operation === 'review') {
      if (scoped.actor.apiKeyId) {
        return openFarmProblemResponse({
          status: 403,
          code: 'ai_act_human_reviewer_required',
          title: 'Human-in-the-loop reviewer required (EU AI Act Art. 14)',
          detail: 'Machine API keys cannot submit human oversight approvals or overrides for AI decisions.',
        })
      }
      const review = parseAssessmentInput(aiReviewFields, body)
      if (!review.ok)
        return assessmentRefusal(review)
      const reviewed = reviewAiActDecision({ ...review.input, farmId: scoped.farmId, reviewer: authActor })
      if (!reviewed.ok) {
        const isNotFound = reviewed.error.toLowerCase().includes('not found')
        return openFarmProblemResponse({
          status: isNotFound ? 404 : 409,
          code: isNotFound ? 'ai_decision_not_found' : 'ai_decision_not_reviewable',
          title: isNotFound ? 'AI decision record not found' : 'AI decision cannot be reviewed in current state',
          detail: reviewed.error,
        })
      }
      return Response.json({ ok: true, data: reviewed.record }, { headers: scoped.headers })
    }

    const parsed = parseAssessmentInput(aiDecisionFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { inputFeatures, confidence, sensorAgeMinutes, ...decision } = parsed.input
    if (!inputFeatures || typeof inputFeatures !== 'object' || Array.isArray(inputFeatures) || Object.keys(inputFeatures).length === 0)
      return assessmentRefusal({ error: 'inputFeatures must be an object with at least one entry.', invalidFields: { inputFeatures: 'an object with at least one entry' } })
    const record = recordAiActDecision({
      ...decision,
      farmId: scoped.farmId,
      inputFeatures: inputFeatures as Record<string, unknown>,
      confidence: parseStrictFiniteNumber(confidence) ?? Number.NaN,
      sensorAgeMinutes: parseStrictFiniteNumber(sensorAgeMinutes) ?? Number.NaN,
    })
    return Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
  },
})

const consentSubjectFields = {
  subjectId: need.string(),
  purpose: need.string(),
}

/** Consent is written down as given: who, for what, to which text, and yes or no. */
const consentFields = {
  ...consentSubjectFields,
  policyVersion: need.string(),
  policyTextHash: need.string(),
  granted: need.boolean(),
}

const consentCheckFields = { ...consentSubjectFields, requiredVersion: maybe.string() }
publishOperations('/api/security/consents', 'operation', { record: consentFields, verify: consentCheckFields })

export const ConsentLedgerAction = new Action({
  name: 'ConsentLedgerAction',
  description: 'Record or verify GDPR Art. 7 hash-chained consent state for farm privacy and data-sharing purposes',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-consent', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['record', 'verify']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    if (asked.input.operation === 'verify') {
      const question = parseAssessmentInput(consentCheckFields, body)
      if (!question.ok)
        return assessmentRefusal(question)
      const { subjectId, purpose, requiredVersion } = question.input
      return Response.json({ ok: true, data: verifyHoldingConsentState(scoped.farmId, subjectId, purpose, requiredVersion) }, { headers: scoped.headers })
    }

    const parsed = parseAssessmentInput(consentFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const consentActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    const entry = recordHoldingConsent({
      ...parsed.input,
      farmId: scoped.farmId,
      actor: consentActor,
    })
    return Response.json({ ok: true, data: entry }, { status: 201, headers: scoped.headers })
  },
})

/** A control nobody confirmed counts as missing. */
const insuranceFields = {
  annualPremiumEur: need.number({ min: 0, max: 100_000_000 }),
  perimeterFusionActive: maybe.boolean(),
  canBusReadOnlyDiode: maybe.boolean(),
  loneWorkerDeadManEnabled: maybe.boolean(),
  wildfireMonitoringActive: maybe.boolean(),
  biosecurityLockActive: maybe.boolean(),
  coldStorageTelemetryActive: maybe.boolean(),
  floodPumpsRedundant: maybe.boolean(),
  offlineIslandBackupReady: maybe.boolean(),
}

publishRequest('/api/security/insurance-actuarial', insuranceFields)

export const InsuranceActuarialAction = new Action({
  name: 'InsuranceActuarialAction',
  description: 'Compute Cyber-Physical Insurance Resilience Score (0-100), grade, premium discount, and Merkle root',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-insurance-actuarial', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const parsed = parseAssessmentInput(insuranceFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { annualPremiumEur, ...claimed } = parsed.input
    const auditChain = verifyHoldingAuditChain(scoped.farmId)
    const activeEdgeDevices = listEdgeDevices(scoped.farmId).filter(d => d.status === 'active')
    const data = evaluateInsuranceActuarialPosture({
      farmId: scoped.farmId,
      annualPremiumEur,
      perimeterFusionActive: claimed.perimeterFusionActive === true,
      hashChainedAuditVerified: auditChain.valid && auditChain.count > 0,
      mtlsDockPinningEnabled: activeEdgeDevices.length > 0,
      canBusReadOnlyDiode: claimed.canBusReadOnlyDiode === true,
      loneWorkerDeadManEnabled: claimed.loneWorkerDeadManEnabled === true,
      wildfireMonitoringActive: claimed.wildfireMonitoringActive === true,
      biosecurityLockActive: claimed.biosecurityLockActive === true,
      coldStorageTelemetryActive: claimed.coldStorageTelemetryActive === true,
      floodPumpsRedundant: claimed.floodPumpsRedundant === true,
      offlineIslandBackupReady: claimed.offlineIslandBackupReady === true,
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

const benchmarkFields = {
  buckets: need.array(need.object({
    regionGeohash5: need.string({ maxLength: 12 }),
    metric: need.string({ maxLength: 64 }),
    distinctHoldings: need.integer({ min: 0 }),
    rawAverage: need.number(),
  }), { minItems: 1, maxItems: MAX_BENCHMARK_BUCKETS }),
  minK: maybe.integer({ min: 5, max: 1000 }),
  epsilon: maybe.number({ min: 0.1, max: 2 }),
  sensitivity: maybe.number({ min: 0.0001, max: 1_000_000, description: 'How far one holding can move the average. 0.35 when left out' }),
}

publishRequest('/api/security/coop-benchmarks', benchmarkFields)

export const CoopPrivacyBenchmarkAction = new Action({
  name: 'CoopPrivacyBenchmarkAction',
  description: 'Publish k-anonymized (k >= 5) and Laplace differentially-private cooperative farm benchmarks',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-coop-benchmarks', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const parsed = parseAssessmentInput(benchmarkFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { buckets, ...privacy } = parsed.input
    const data = protectCooperativeBenchmarks(buckets, privacy)
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})
