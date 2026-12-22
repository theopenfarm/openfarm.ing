import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { BILLING_UNITS, computeMachineryRingSettlement, VAT_REGIMES } from '../../Support/fleet/machinery-ring'
import { AGRI_PV_CATEGORIES, evaluateMicrogridAgriPv } from '../../Support/fleet/microgrid-agripv'
import { evaluatePoultryWelfare, POULTRY_TYPES } from '../../Support/herding/poultry-welfare'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { AI_ACT_DOMAINS, AI_ACT_RISK_TIERS, listHoldingAiDecisions, recordAiActDecision, reviewAiActDecision, summarizeAiActGovernance } from '../../Support/security/ai-act-ledger'
import {
  approveHoldingBreakGlass,
  DATA_CLASSIFICATION_LEVELS,
  evaluateHoldingEgressDlp,
  listHoldingBreakGlass,
  requestHoldingBreakGlass,
  revokeHoldingBreakGlass,
} from '../../Support/security/breakglass-dlp'
import { exportHoldingSiemFeed, recordHoldingConsent, verifyHoldingConsentState } from '../../Support/security/consent-siem'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import {
  checkInLoneWorkerSession,
  closeLoneWorkerSession,
  evaluateAgriculturalLaborSafety,
  evaluateLoneWorkerCheckIns,
  isLoneWorker,
  listLoneWorkerSessions,
  SOLO_TASK_TYPES,
  startLoneWorkerSession,
} from '../../Support/security/lone-worker-safety'
import { evaluatePlatformSlo, getHoldingQuotaSnapshot } from '../../Support/security/slo-quota'
import { requireScopedHolding } from '../../Support/session'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

export const PoultryWelfareAction = defineAssessment({
  name: 'PoultryWelfareAction',
  description: 'Evaluate EU Dir. 2007/43 and German TierSchNutztV poultry stocking, NH3/CO2, and HPAI housing compliance',
  path: '/api/herding/poultry-welfare',
  limit: 'herding-poultry-welfare',
  fields: {
    productionType: need.oneOf(POULTRY_TYPES),
    birdCount: need.integer({ min: 1, max: 10_000_000 }),
    avgLiveWeightKg: need.number({ min: 0.01, max: 50 }),
    usableFloorAreaM2: need.number({ min: 0.1, max: 1_000_000 }),
    nh3Ppm: need.number({ min: 0, max: 10_000 }),
    co2Ppm: need.number({ min: 0, max: 1_000_000 }),
    litterMoisturePct: need.number({ min: 0, max: 100 }),
    cumulativeMortalityPct: need.number({ min: 0, max: 100 }),
    flockAgeDays: need.integer({ min: 0, max: 2000 }),
    hpaiHousingOrderActive: need.boolean(),
    popHolesOpen: need.boolean(),
    // Each of these allows more birds, so leaving it out keeps the lower limit.
    automatedClimateControl: maybe.boolean(),
    densityNotified: maybe.boolean(),
    extensiveOrOrganic: maybe.boolean(),
    previousCycleDensitiesKgPerM2: maybe.array(need.number({ min: 0, max: 500 }), { maxItems: 20 }),
  },
  evaluate: input => evaluatePoultryWelfare({ ...input, automatedClimateControl: input.automatedClimateControl ?? false }),
})

export const MicrogridAgriPvAction = defineAssessment({
  name: 'MicrogridAgriPvAction',
  description: 'Evaluate DIN SPEC 91434 Agri-PV compliance, peak-shaving cap, and EEG §51 negative-price arbitrage',
  path: '/api/fleet/microgrid-agripv',
  limit: 'fleet-microgrid-agripv',
  fields: {
    agriPvCategory: need.oneOf(AGRI_PV_CATEGORIES),
    totalParcelHa: need.number({ min: 0.001, max: 100_000 }),
    pvFootprintLossHa: need.number({ min: 0, max: 100_000 }),
    referenceCropYieldPct: need.number({ min: 0, max: 1000 }),
    solarGenerationKw: need.number({ min: 0, max: 1_000_000 }),
    biogasChpKw: need.number({ min: 0, max: 1_000_000 }),
    farmLoadKw: need.number({ min: 0, max: 1_000_000 }),
    batterySocPct: need.number({ min: 0, max: 100 }),
    batteryMaxChargeKw: need.number({ min: 0, max: 1_000_000 }),
    batteryMaxDischargeKw: need.number({ min: 0, max: 1_000_000 }),
    gridPeakCapKw: need.number({ min: 0, max: 1_000_000 }),
    epexSpotEurPerMwh: need.number({ min: -100_000, max: 100_000 }),
    coldStorePreCoolHeadroomKw: maybe.number({ min: 0, max: 1_000_000 }),
  },
  evaluate: evaluateMicrogridAgriPv,
})

export const MachineryRingAction = defineAssessment({
  name: 'MachineryRingAction',
  description: 'Compute Maschinenring/KTBL cooperative machinery settlement with German §24 UStG vs. 19% VAT',
  path: '/api/fleet/machinery-ring',
  limit: 'fleet-machinery-ring',
  fields: {
    providerHoldingName: need.string(),
    recipientHoldingName: need.string(),
    machineLabel: need.string(),
    unit: need.oneOf(BILLING_UNITS),
    quantity: need.number({ min: 0, max: 1_000_000 }),
    ktblBaseRateEur: need.number({ min: 0, max: 1_000_000 }),
    operatorHours: need.number({ min: 0, max: 100_000 }),
    operatorRateEurPerHour: need.number({ min: 0, max: 10_000 }),
    dieselUsedLiters: need.number({ min: 0, max: 1_000_000 }),
    dieselEurPerLiter: need.number({ min: 0, max: 1000 }),
    vatRegime: need.oneOf(VAT_REGIMES),
    flatRateVatPct: maybe.number({ min: 0, max: 30 }),
    workDateIso: need.timestamp(),
  },
  evaluate: computeMachineryRingSettlement,
})

const loneWorkerFields = {
  // The native apps say `end` for what the console calls `close`.
  operation: maybe.oneOf(['start', 'check_in', 'close', 'end', 'list', 'check_overdue', 'evaluate_labor']),
  sessionId: maybe.string(),
  ownerOverride: maybe.boolean(),
  taskType: maybe.oneOf(SOLO_TASK_TYPES),
  locationLabel: maybe.string({ maxLength: 120 }),
  checkInIntervalMinutes: maybe.number({ min: 10, max: 60 }),
  ropsAndPtoChecked: maybe.boolean(),
  gasMonitorActive: maybe.boolean(),
}

/** Working hours and heat are judged on what was measured, never on a typical day. */
const laborFields = {
  hoursWorkedToday: need.number({ min: 0, max: 24 }),
  hoursRestSinceLastShift: need.number({ min: 0, max: 100_000 }),
  wbgtTempC: need.number({ min: -60, max: 70 }),
}

export const LoneWorkerAction = new Action({
  name: 'LoneWorkerAction',
  description: 'Start SVLFG lone-worker dead-man session, check overdue workers, or evaluate ArbZG/WBGT labor safety',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-lone-worker', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true, memberScope: 'lone_worker:self' })
    if (!scoped.ok)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : scoped.response

    // The overview page posts a form; the security page and the apps post JSON.
    const fromForm = wantsHtml(request)
    const back = (outcome: string) => seeOther(withFarmQuery(`/dashboard?${outcome}`, scoped.farmId), request)
    const refuse = (problem: Parameters<typeof openFarmProblemResponse>[0], outcome = 'solo') => fromForm ? back(`e=${outcome}`) : openFarmProblemResponse(problem)
    const answer = (data: unknown, outcome: string, status = 200) => fromForm ? back(`ok=${outcome}`) : Response.json({ ok: true, data }, { status, headers: scoped.headers })

    const parsed = parseAssessmentInput(loneWorkerFields, fromForm ? Object.fromEntries(Object.keys(loneWorkerFields).map(key => [key, request.get(key)])) : jsonBodyOf(request))
    if (!parsed.ok) {
      return refuse({
        status: 422,
        code: 'lone_worker_request_unreadable',
        title: 'Lone-worker request cannot be read',
        detail: parsed.error,
      })
    }
    const body = parsed.input
    const op = body.operation ?? 'start'
    if (op === 'evaluate_labor') {
      const labor = parseAssessmentInput(laborFields, jsonBodyOf(request))
      if (!labor.ok)
        return assessmentRefusal(labor)
      return Response.json({ ok: true, data: evaluateAgriculturalLaborSafety(labor.input) }, { headers: scoped.headers })
    }
    if (op === 'check_overdue') {
      if (!scoped.permits('security:write')) {
        return refuse({
          status: 403,
          code: 'lone_worker_overdue_forbidden',
          title: 'Not available to this role',
          detail: 'Checking everyone\'s timers needs permission to manage the holding\'s security.',
        })
      }
      return Response.json({ ok: true, data: evaluateLoneWorkerCheckIns(scoped.farmId) }, { headers: scoped.headers })
    }
    const authenticatedActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    if (op === 'list') {
      // `worker` is the caller, so a second device can find the shift they already started.
      // Who else is out alone, and where, is for those who see the holding's security.
      const everyone = scoped.actor.apiKeyId || scoped.permits('security:read')
      const sessions = listLoneWorkerSessions(scoped.farmId).filter(session => everyone || isLoneWorker(session, authenticatedActor))
      return Response.json({ ok: true, data: { worker: authenticatedActor, sessions } }, { headers: scoped.headers })
    }
    if (op === 'check_in') {
      if (scoped.actor.apiKeyId) {
        return refuse({
          status: 403,
          code: 'lone_worker_human_required',
          title: 'Human operator session required for lone-worker check-in',
          detail: 'Machine API keys cannot submit dead-man check-ins on behalf of a lone worker.',
        })
      }
      const sessionId = body.sessionId ?? ''
      const res = checkInLoneWorkerSession(scoped.farmId, sessionId, authenticatedActor)
      if (!res.ok) {
        return refuse({
          status: res.error.includes('belongs to another worker') ? 403 : 422,
          code: 'lone_worker_checkin_failed',
          title: 'Lone-worker check-in failed',
          detail: res.error,
        })
      }
      return answer(res.session, 'solo_checked_in')
    }
    // Installed apps send `end`. It must close the shift, or its timer runs out as a false alarm.
    if (op === 'close' || op === 'end') {
      if (scoped.actor.apiKeyId) {
        return refuse({
          status: 403,
          code: 'lone_worker_human_required',
          title: 'Human operator session required to close lone-worker session',
          detail: 'Machine API keys cannot close a lone-worker dead-man session.',
        })
      }
      const sessionId = body.sessionId ?? ''
      const requestedOverride = body.ownerOverride === true
      if (requestedOverride && scoped.accessVia !== 'owner') {
        return refuse({
          status: 403,
          code: 'lone_worker_owner_override_required',
          title: 'Holding owner required for lone-worker override',
          detail: 'Only the holding owner can force-close another worker\'s active lone-worker safety timer.',
        })
      }
      const allowOwnerOverride = requestedOverride && scoped.accessVia === 'owner'
      const res = closeLoneWorkerSession(scoped.farmId, sessionId, authenticatedActor, Date.now(), { allowOwnerOverride })
      if (!res.ok) {
        return refuse({
          status: res.error.includes('belongs to another worker') ? 403 : 422,
          code: 'lone_worker_close_failed',
          title: 'Lone-worker close failed',
          detail: res.error,
        })
      }
      return answer(res.session, 'solo_ended')
    }

    if (op !== 'start') {
      return refuse({
        status: 422,
        code: 'lone_worker_unknown_operation',
        title: 'Unknown operation',
        detail: 'operation must be start, check_in, close, list, check_overdue or evaluate_labor.',
      })
    }

    // The worker names the task and the place, and ticks the checklist themself: nothing is assumed.
    const { taskType, locationLabel } = body
    if (!taskType || !locationLabel) {
      return refuse({
        status: 422,
        code: 'lone_worker_task_required',
        title: 'Name the task and where it happens',
        detail: `taskType must be one of ${SOLO_TASK_TYPES.join(', ')}, and locationLabel says where the worker will be.`,
      })
    }
    const started = startLoneWorkerSession({
      farmId: scoped.farmId,
      workerId: authenticatedActor,
      taskType,
      locationLabel,
      checkInIntervalMinutes: body.checkInIntervalMinutes,
      ropsAndPtoChecked: body.ropsAndPtoChecked === true,
      gasMonitorActive: body.gasMonitorActive === true,
    })
    if (!started.ok) {
      return refuse({
        status: 422,
        code: 'lone_worker_safety_blocked',
        title: 'Lone-worker safety precondition failed',
        detail: started.error,
      }, 'solo_start')
    }
    return answer(started.session, 'solo_started', 201)
  },
})

export const BreakGlassListAction = new Action({
  name: 'BreakGlassListAction',
  description: 'List JIT break-glass privilege elevation grants for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-breakglass-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({ ok: true, data: { grants: listHoldingBreakGlass(scoped.farmId) } }, { headers: scoped.headers })
  },
})

const breakGlassFields = {
  operation: maybe.oneOf(['request', 'approve', 'revoke']),
  grantId: maybe.string(),
  scope: maybe.string(),
  reason: maybe.string({ maxLength: 2000 }),
  ticketId: maybe.string(),
  ttlSeconds: maybe.number({ min: 1 }),
}

export const BreakGlassManageAction = new Action({
  name: 'BreakGlassManageAction',
  description: 'Ask the holding owner for time-boxed break-glass access, or approve or revoke it',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-breakglass-manage', 30).per('hour')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : scoped.response

    const back = (outcome: string) => seeOther(withFarmQuery(`/dashboard/security?${outcome}`, scoped.farmId), request)
    const refuse = (status: number, code: string, title: string, detail: string) => wantsHtml(request)
      ? back('e=break_glass')
      : openFarmProblemResponse({ status, code, title, detail })

    if (scoped.actor.apiKeyId)
      return refuse(403, 'breakglass_human_operator_required', 'Human operator session required for break-glass elevation', 'Machine API keys cannot initiate, approve, or revoke break-glass access.')

    // The page posts a form and the API posts JSON: `get` reads either.
    const sent = Object.fromEntries(Object.keys(breakGlassFields).map(key => [key, request.get(key)]))
    const parsed = parseAssessmentInput(breakGlassFields, sent)
    if (!parsed.ok)
      return refuse(422, 'breakglass_rejected', 'Break-glass request cannot be read', parsed.error)
    const body = parsed.input
    const op = body.operation ?? 'request'
    const grantId = body.grantId ?? ''
    const actor = `user:${scoped.actor.userId}`
    const isOwner = scoped.accessVia === 'owner'

    if (op === 'approve' && !isOwner)
      return refuse(403, 'breakglass_owner_approval_required', 'Holding owner approval required', 'Only the owner of the holding can approve break-glass access.')
    if (op === 'revoke' && !isOwner && !listHoldingBreakGlass(scoped.farmId).some(grant => grant.id === grantId && grant.actorId === actor))
      return refuse(403, 'breakglass_not_yours', 'Not your request', 'Only the owner, or the person who asked, can end break-glass access.')
    if (op === 'request' && isOwner)
      return refuse(422, 'breakglass_not_needed', 'Not needed', 'The owner of the holding can already do this.')

    const result = op === 'approve'
      ? approveHoldingBreakGlass(scoped.farmId, grantId, actor)
      : op === 'revoke'
        ? revokeHoldingBreakGlass(scoped.farmId, grantId, actor)
        : requestHoldingBreakGlass({
            farmId: scoped.farmId,
            actorId: actor,
            scope: body.scope ?? '',
            reason: body.reason ?? '',
            ticketId: body.ticketId,
            ttlSeconds: body.ttlSeconds,
          })

    if (!result.ok)
      return refuse(422, 'breakglass_rejected', 'Break-glass request rejected', result.error)
    if (wantsHtml(request))
      return back(`ok=break_glass_${op}`)
    return Response.json({ ok: true, data: result.grant }, { status: op === 'request' ? 201 : 200, headers: scoped.headers })
  },
})

export const EgressDlpCheckAction = defineAssessment({
  name: 'EgressDlpCheckAction',
  description: 'Classify payload sensitivity and enforce clearance-gated egress DLP policy redaction',
  path: '/api/security/egress-dlp',
  limit: 'security-egress-dlp',
  fields: {
    destination: need.string(),
    maxAllowedLevel: need.oneOf(DATA_CLASSIFICATION_LEVELS),
    allowRedaction: maybe.boolean(),
    payload: need.json('The document to classify'),
  },
  evaluate: evaluateHoldingEgressDlp,
})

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
      const question = parseAssessmentInput({ ...consentSubjectFields, requiredVersion: maybe.string() }, body)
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

export const SiemExportAction = new Action({
  name: 'SiemExportAction',
  description: 'Export holding security audit feed in OCSF v1.1 NDJSON or ArcSight CEF format',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-siem-export', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const format = String(request.get('format') ?? 'ocsf').toLowerCase() === 'cef' ? 'cef' : 'ocsf'
    const limit = Number(request.get('limit') ?? 100)
    const exported = exportHoldingSiemFeed(scoped.farmId, format, Number.isFinite(limit) ? limit : 100)
    return new Response(exported.payload, {
      status: 200,
      headers: {
        ...scoped.headers,
        'Content-Type': exported.contentType,
        'X-OpenFarming-SIEM-Format': exported.format,
        'X-OpenFarming-SIEM-Count': String(exported.count),
        'X-OpenFarming-SIEM-SHA256': exported.sha256,
      },
    })
  },
})

export const SloQuotaStatusAction = new Action({
  name: 'SloQuotaStatusAction',
  description: 'Inspect platform SLO error-budget burn rate and holding multi-dimensional quota utilization',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-slo-quota', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    return Response.json({
      ok: true,
      data: {
        slo: evaluatePlatformSlo(),
        quotas: getHoldingQuotaSnapshot(scoped.farmId),
      },
    }, { headers: scoped.headers })
  },
})

export default PoultryWelfareAction
