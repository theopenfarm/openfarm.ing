import type { AiActRiskTier, AiDecisionRecord } from '../../Support/security/ai-act-ledger'
import type { DataClassificationLevel } from '../../Support/security/breakglass-dlp'
import type { SoloTaskType } from '../../Support/security/lone-worker-safety'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { computeMachineryRingSettlement } from '../../Support/fleet/machinery-ring'
import { evaluateMicrogridAgriPv } from '../../Support/fleet/microgrid-agripv'
import { evaluatePoultryWelfare } from '../../Support/herding/poultry-welfare'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { listHoldingAiDecisions, recordAiActDecision, reviewAiActDecision, summarizeAiActGovernance } from '../../Support/security/ai-act-ledger'
import {
  approveHoldingBreakGlass,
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
  listLoneWorkerSessions,
  SOLO_TASK_TYPES,
  startLoneWorkerSession,
} from '../../Support/security/lone-worker-safety'
import { evaluatePlatformSlo, getHoldingQuotaSnapshot } from '../../Support/security/slo-quota'
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const PoultryWelfareAction = new Action({
  name: 'PoultryWelfareAction',
  description: 'Evaluate EU Dir. 2007/43 and German TierSchNutztV poultry stocking, NH3/CO2, and HPAI housing compliance',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-poultry-welfare', 60).per('minute')
    const body = getBody(request)
    const data = evaluatePoultryWelfare({
      productionType: (body.productionType ?? 'broiler') as 'broiler' | 'laying_hen_barn' | 'laying_hen_free_range',
      birdCount: Number(body.birdCount ?? 12_000),
      avgLiveWeightKg: Number(body.avgLiveWeightKg ?? 2.1),
      usableFloorAreaM2: Number(body.usableFloorAreaM2 ?? 800),
      nh3Ppm: Number(body.nh3Ppm ?? 14),
      co2Ppm: Number(body.co2Ppm ?? 2100),
      litterMoisturePct: Number(body.litterMoisturePct ?? 26),
      cumulativeMortalityPct: Number(body.cumulativeMortalityPct ?? 2.4),
      flockAgeDays: Number(body.flockAgeDays ?? 32),
      automatedClimateControl: body.automatedClimateControl === true,
      hpaiHousingOrderActive: Boolean(body.hpaiHousingOrderActive),
      popHolesOpen: Boolean(body.popHolesOpen),
      densityNotified: body.densityNotified === true,
      previousCycleDensitiesKgPerM2: Array.isArray(body.previousCycleDensitiesKgPerM2) ? body.previousCycleDensitiesKgPerM2.map(Number) : undefined,
      extensiveOrOrganic: body.extensiveOrOrganic === true,
    })
    return Response.json({ ok: true, data })
  },
})

export const MicrogridAgriPvAction = new Action({
  name: 'MicrogridAgriPvAction',
  description: 'Evaluate DIN SPEC 91434 Agri-PV compliance, peak-shaving cap, and EEG §51 negative-price arbitrage',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-microgrid-agripv', 60).per('minute')
    const body = getBody(request)
    const data = evaluateMicrogridAgriPv({
      agriPvCategory: (body.agriPvCategory ?? 'cat1_elevated') as 'cat1_elevated' | 'cat2_inter_row',
      totalParcelHa: Number(body.totalParcelHa ?? 12),
      pvFootprintLossHa: Number(body.pvFootprintLossHa ?? 0.9),
      referenceCropYieldPct: Number(body.referenceCropYieldPct ?? 78),
      solarGenerationKw: Number(body.solarGenerationKw ?? 180),
      biogasChpKw: Number(body.biogasChpKw ?? 75),
      farmLoadKw: Number(body.farmLoadKw ?? 110),
      batterySocPct: Number(body.batterySocPct ?? 55),
      batteryMaxChargeKw: Number(body.batteryMaxChargeKw ?? 80),
      batteryMaxDischargeKw: Number(body.batteryMaxDischargeKw ?? 80),
      gridPeakCapKw: Number(body.gridPeakCapKw ?? 95),
      epexSpotEurPerMwh: Number(body.epexSpotEurPerMwh ?? 42),
      coldStorePreCoolHeadroomKw: body.coldStorePreCoolHeadroomKw !== undefined ? Number(body.coldStorePreCoolHeadroomKw) : 35,
    })
    return Response.json({ ok: true, data })
  },
})

export const MachineryRingAction = new Action({
  name: 'MachineryRingAction',
  description: 'Compute Maschinenring/KTBL cooperative machinery settlement with German §24 UStG vs. 19% VAT',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-machinery-ring', 60).per('minute')
    const body = getBody(request)
    const data = computeMachineryRingSettlement({
      providerHoldingName: String(body.providerHoldingName ?? 'Hof Lindner'),
      recipientHoldingName: String(body.recipientHoldingName ?? 'Gut Bergfeld'),
      machineLabel: String(body.machineLabel ?? 'Claas Lexion 8700 Combine'),
      unit: (body.unit ?? 'hectare') as 'hectare' | 'hour' | 'cubic_meter',
      quantity: Number(body.quantity ?? 28),
      ktblBaseRateEur: Number(body.ktblBaseRateEur ?? 145),
      operatorHours: Number(body.operatorHours ?? 7.5),
      operatorRateEurPerHour: Number(body.operatorRateEurPerHour ?? 34),
      dieselUsedLiters: Number(body.dieselUsedLiters ?? 410),
      dieselEurPerLiter: Number(body.dieselEurPerLiter ?? 1.52),
      vatRegime: (body.vatRegime ?? 'ustg_24_flat_rate') as 'ustg_24_flat_rate' | 'standard_19_pct',
      flatRateVatPct: body.flatRateVatPct !== undefined ? Number(body.flatRateVatPct) : 7.8,
      workDateIso: String(body.workDateIso ?? new Date().toISOString().slice(0, 10)),
    })
    return Response.json({ ok: true, data })
  },
})

export const LoneWorkerAction = new Action({
  name: 'LoneWorkerAction',
  description: 'Start SVLFG lone-worker dead-man session, check overdue workers, or evaluate ArbZG/WBGT labor safety',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-lone-worker', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const op = String(body.operation ?? 'start')
    if (op === 'evaluate_labor') {
      const labor = evaluateAgriculturalLaborSafety({
        hoursWorkedToday: Number(body.hoursWorkedToday ?? 8.5),
        hoursRestSinceLastShift: Number(body.hoursRestSinceLastShift ?? 11.5),
        wbgtTempC: Number(body.wbgtTempC ?? 24),
      })
      return Response.json({ ok: true, data: labor }, { headers: scoped.headers })
    }
    if (op === 'check_overdue') {
      return Response.json({ ok: true, data: evaluateLoneWorkerCheckIns(scoped.farmId) }, { headers: scoped.headers })
    }
    const authenticatedActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    if (op === 'list') {
      // `worker` is the caller, so a second device can find the shift they already started.
      return Response.json({ ok: true, data: { worker: authenticatedActor, sessions: listLoneWorkerSessions(scoped.farmId) } }, { headers: scoped.headers })
    }
    if (op === 'check_in') {
      if (scoped.actor.apiKeyId) {
        return openFarmProblemResponse({
          status: 403,
          code: 'lone_worker_human_required',
          title: 'Human operator session required for lone-worker check-in',
          detail: 'Machine API keys cannot submit dead-man check-ins on behalf of a lone worker.',
        })
      }
      const sessionId = String(body.sessionId ?? '').trim()
      const res = checkInLoneWorkerSession(scoped.farmId, sessionId, authenticatedActor)
      if (!res.ok) {
        return openFarmProblemResponse({
          status: res.error.includes('belongs to another worker') ? 403 : 422,
          code: 'lone_worker_checkin_failed',
          title: 'Lone-worker check-in failed',
          detail: res.error,
        })
      }
      return Response.json({ ok: true, data: res.session }, { headers: scoped.headers })
    }
    // Installed apps send `end`. It must close the shift, or its timer runs out as a false alarm.
    if (op === 'close' || op === 'end') {
      if (scoped.actor.apiKeyId) {
        return openFarmProblemResponse({
          status: 403,
          code: 'lone_worker_human_required',
          title: 'Human operator session required to close lone-worker session',
          detail: 'Machine API keys cannot close a lone-worker dead-man session.',
        })
      }
      const sessionId = String(body.sessionId ?? '').trim()
      const requestedOverride = Boolean(body.ownerOverride)
      if (requestedOverride && scoped.accessVia !== 'owner') {
        return openFarmProblemResponse({
          status: 403,
          code: 'lone_worker_owner_override_required',
          title: 'Holding owner required for lone-worker override',
          detail: 'Only the holding owner can force-close another worker\'s active lone-worker safety timer.',
        })
      }
      const allowOwnerOverride = requestedOverride && scoped.accessVia === 'owner'
      const res = closeLoneWorkerSession(scoped.farmId, sessionId, authenticatedActor, Date.now(), { allowOwnerOverride })
      if (!res.ok) {
        return openFarmProblemResponse({
          status: res.error.includes('belongs to another worker') ? 403 : 422,
          code: 'lone_worker_close_failed',
          title: 'Lone-worker close failed',
          detail: res.error,
        })
      }
      return Response.json({ ok: true, data: res.session }, { headers: scoped.headers })
    }

    if (op !== 'start') {
      return openFarmProblemResponse({
        status: 422,
        code: 'lone_worker_unknown_operation',
        title: 'Unknown operation',
        detail: 'operation must be start, check_in, close, list, check_overdue or evaluate_labor.',
      })
    }

    // The worker names the task and the place, and ticks the checklist themself: nothing is assumed.
    const taskType = String(body.taskType ?? '')
    const locationLabel = String(body.locationLabel ?? '').trim()
    if (!(SOLO_TASK_TYPES as readonly string[]).includes(taskType) || !locationLabel) {
      return openFarmProblemResponse({
        status: 422,
        code: 'lone_worker_task_required',
        title: 'Name the task and where it happens',
        detail: `taskType must be one of ${SOLO_TASK_TYPES.join(', ')}, and locationLabel says where the worker will be.`,
      })
    }
    const started = startLoneWorkerSession({
      farmId: scoped.farmId,
      workerId: authenticatedActor,
      taskType: taskType as SoloTaskType,
      locationLabel,
      checkInIntervalMinutes: body.checkInIntervalMinutes !== undefined ? Number(body.checkInIntervalMinutes) : undefined,
      ropsAndPtoChecked: body.ropsAndPtoChecked === true,
      gasMonitorActive: body.gasMonitorActive === true,
    })
    if (!started.ok) {
      return openFarmProblemResponse({
        status: 422,
        code: 'lone_worker_safety_blocked',
        title: 'Lone-worker safety precondition failed',
        detail: started.error,
      })
    }
    return Response.json({ ok: true, data: started.session }, { status: 201, headers: scoped.headers })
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

export const BreakGlassManageAction = new Action({
  name: 'BreakGlassManageAction',
  description: 'Request, dual-approve, or revoke a time-boxed JIT break-glass elevation grant',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-breakglass-manage', 30).per('hour')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const op = String(body.operation ?? 'request')
    // Always bind break-glass actor to the underlying userId so a user cannot request via their own API key and self-approve via browser session
    const actor = scoped.actor.userId > 0
      ? `user:${scoped.actor.userId}`
      : String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : 'unknown'))

    if ((op === 'approve' || op === 'request' || op === 'revoke') && scoped.actor.apiKeyId) {
      return openFarmProblemResponse({
        status: 403,
        code: 'breakglass_human_operator_required',
        title: 'Human operator session required for break-glass elevation',
        detail: 'Machine API keys cannot initiate, approve, or revoke JIT break-glass privilege elevations.',
      })
    }

    if (op === 'approve') {
      const grantId = String(body.grantId ?? '')
      const targetGrant = listHoldingBreakGlass(scoped.farmId).find(g => g.id === grantId)
      const ownerOnlyScopes = new Set(['legal_hold_release', 'firmware_key_rotate'])
      if (targetGrant && ownerOnlyScopes.has(targetGrant.scope) && scoped.accessVia !== 'owner') {
        return openFarmProblemResponse({
          status: 403,
          code: 'breakglass_owner_approval_required',
          title: 'Holding owner approval required',
          detail: `Break-glass scope "${targetGrant.scope}" requires approval from the holding owner.`,
        })
      }
    }

    const result = op === 'approve'
      ? approveHoldingBreakGlass(scoped.farmId, String(body.grantId ?? ''), actor)
      : op === 'revoke'
        ? revokeHoldingBreakGlass(scoped.farmId, String(body.grantId ?? ''), actor)
        : requestHoldingBreakGlass({
            farmId: scoped.farmId,
            actorId: actor,
            scope: String(body.scope ?? 'emergency_halt_override'),
            reason: String(body.reason ?? ''),
            ticketId: body.ticketId ? String(body.ticketId) : null,
            ttlSeconds: body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : 900,
            requireDualApproval: true,
          })

    if (!result.ok) {
      return openFarmProblemResponse({
        status: 422,
        code: 'breakglass_rejected',
        title: 'JIT break-glass request rejected',
        detail: result.error,
      })
    }
    return Response.json({ ok: true, data: result.grant }, { status: op === 'request' ? 201 : 200, headers: scoped.headers })
  },
})

export const EgressDlpCheckAction = new Action({
  name: 'EgressDlpCheckAction',
  description: 'Classify payload sensitivity and enforce clearance-gated egress DLP policy redaction',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-egress-dlp', 60).per('minute')
    const body = getBody(request)
    const data = evaluateHoldingEgressDlp({
      destination: String(body.destination ?? 'external_partner'),
      maxAllowedLevel: (body.maxAllowedLevel ?? 'confidential') as DataClassificationLevel,
      allowRedaction: Boolean(body.allowRedaction),
      payload: body.payload ?? {},
    })
    return Response.json({ ok: true, data })
  },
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

    const body = getBody(request)
    const authActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    if (String(body.operation ?? 'record') === 'review') {
      if (scoped.actor.apiKeyId) {
        return openFarmProblemResponse({
          status: 403,
          code: 'ai_act_human_reviewer_required',
          title: 'Human-in-the-loop reviewer required (EU AI Act Art. 14)',
          detail: 'Machine API keys cannot submit human oversight approvals or overrides for AI decisions.',
        })
      }
      if (!['approved', 'overridden'].includes(body.verdict))
        return Response.json({ ok: false, message: 'Select approved or overridden.' }, { status: 422, headers: scoped.headers })
      const reviewed = reviewAiActDecision({
        farmId: scoped.farmId,
        decisionId: String(body.decisionId ?? ''),
        reviewer: authActor,
        verdict: body.verdict,
        note: body.note ? String(body.note) : undefined,
      })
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

    const ALLOWED_AI_DOMAINS = new Set<AiDecisionRecord['domain']>([
      'agronomy_copilot',
      'predator_detection',
      'autonomous_herding',
      'disease_forecast',
      'spray_prescription',
    ])
    const ALLOWED_RISK_TIERS = new Set<AiActRiskTier>(['minimal', 'limited', 'high_risk'])
    const rawDomain = body.domain !== undefined ? String(body.domain).trim() : ''
    const rawRiskTier = body.riskTier !== undefined ? String(body.riskTier).trim() : ''
    if (!ALLOWED_AI_DOMAINS.has(rawDomain as AiDecisionRecord['domain'])) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_ai_domain',
        title: 'Invalid EU AI Act domain',
        detail: `Unsupported domain "${rawDomain}". Expected one of: ${[...ALLOWED_AI_DOMAINS].join(', ')}.`,
      })
    }
    if (!ALLOWED_RISK_TIERS.has(rawRiskTier as AiActRiskTier)) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_ai_risk_tier',
        title: 'Invalid EU AI Act risk tier',
        detail: `Unsupported riskTier "${rawRiskTier}". Expected one of: minimal, limited, high_risk.`,
      })
    }

    if (![body.modelId, body.modelVersion, body.recommendation].every(v => typeof v === 'string' && v.trim())
      || !body.inputFeatures || Array.isArray(body.inputFeatures) || typeof body.inputFeatures !== 'object' || !Object.keys(body.inputFeatures).length)
      return Response.json({ ok: false, message: 'Provide model provenance, input features and recommendation.' }, { status: 422, headers: scoped.headers })
    const record = recordAiActDecision({
      farmId: scoped.farmId,
      modelId: body.modelId,
      modelVersion: body.modelVersion,
      domain: rawDomain as AiDecisionRecord['domain'],
      riskTier: rawRiskTier as AiActRiskTier,
      inputFeatures: body.inputFeatures,
      confidence: body.confidence,
      sensorAgeMinutes: body.sensorAgeMinutes,
      recommendation: body.recommendation,
    })
    return Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
  },
})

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

    const body = getBody(request)
    if (String(body.operation ?? 'record') === 'verify') {
      const state = verifyHoldingConsentState(
        scoped.farmId,
        String(body.subjectId ?? ''),
        String(body.purpose ?? 'camera_perimeter'),
        body.requiredVersion ? String(body.requiredVersion) : undefined,
      )
      return Response.json({ ok: true, data: state }, { headers: scoped.headers })
    }

    const consentActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    const entry = recordHoldingConsent({
      farmId: scoped.farmId,
      subjectId: String(body.subjectId ?? 'neighbor-1'),
      purpose: String(body.purpose ?? 'camera_perimeter'),
      policyVersion: String(body.policyVersion ?? '2026.1'),
      policyTextHash: String(body.policyTextHash ?? 'sha256:policy-2026-1'),
      granted: Boolean(body.granted),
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
