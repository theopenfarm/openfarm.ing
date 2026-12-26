import type { HoldingEnvelopeCiphertext } from '../../Support/security/envelope-receipts'
import { problemResponse } from '../../Support/problem-response'
import type { HoldingMacaroon } from '../../Support/security/macaroon-delegation'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishOperations, publishRequest, requiring } from '../../Support/assessment'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateHoldingAbac, validateHoldingRedirect } from '../../Support/security/abac-bulkhead'
import { approveHoldingBreakGlass, DATA_CLASSIFICATION_LEVELS, evaluateHoldingEgressDlp, listHoldingBreakGlass, requestHoldingBreakGlass, revokeHoldingBreakGlass } from '../../Support/security/breakglass-dlp'
import { listHoldingCanaries, mintHoldingCanaryToken } from '../../Support/security/canary-mtls'
import { MAX_PLAINTEXT_BYTES, openHoldingEvidenceEnvelope, sealHoldingEvidenceEnvelope } from '../../Support/security/envelope-receipts'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { HOLDING_FEATURE_KEYS, isHoldingFeatureEnabled, isHoldingFeatureKey, listHoldingFeaturePoliciesForFarm, setHoldingFeaturePolicy } from '../../Support/security/feature-killswitch'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { attenuateHoldingMacaroon, mintHoldingMacaroon, revokeHoldingMacaroon, verifyHoldingMacaroon } from '../../Support/security/macaroon-delegation'
import { evaluateHoldingIpAccess, evaluateLoginAnomaly, resolveRightmostUntrustedIp } from '../../Support/security/network-threat-guard'
import { issueHoldingSecretLease, revokeHoldingLeasesByPrefix } from '../../Support/security/secret-leases'
import { combineHoldingRecoveryShares, splitHoldingRecoveryKey } from '../../Support/security/shamir-key-transparency'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

export const FeatureKillSwitchListAction = new Action({
  name: 'FeatureKillSwitchListAction',
  description: 'List active holding feature gates and emergency autonomous kill-switches',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-killswitch-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const { farmId } = scoped
    const featureKey = String(request.get('feature') ?? '').trim()
    if (featureKey) {
      if (!isHoldingFeatureKey(featureKey))
        return openFarmProblemResponse({ status: 404, code: 'unknown_feature_key', title: 'Unknown feature', detail: `Known features: ${HOLDING_FEATURE_KEYS.join(', ')}.` })
      return Response.json({ ok: true, data: isHoldingFeatureEnabled(featureKey, farmId) }, { headers: scoped.headers })
    }
    return Response.json({ ok: true, data: { farmId, policies: listHoldingFeaturePoliciesForFarm(farmId) } }, { headers: scoped.headers })
  },
})

const killSwitchFields = {
  enabled: maybe.boolean(),
  globalKillSwitch: maybe.boolean(),
}

publishRequest('/api/security/kill-switches', { featureKey: need.oneOf(HOLDING_FEATURE_KEYS), ...killSwitchFields }, { anyOf: [{ required: ['enabled'] }, { required: ['globalKillSwitch'] }] })

export const FeatureKillSwitchUpdateAction = new Action({
  name: 'FeatureKillSwitchUpdateAction',
  description: 'Toggle a per-holding or global emergency kill-switch for an autonomous workflow',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-killswitch-update', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const featureKey = String(body.featureKey ?? request.get('feature_key') ?? '').trim()
    if (!isHoldingFeatureKey(featureKey)) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/security?farm=${scoped.farmId}&e=killswitch`, request)
      return openFarmProblemResponse({ status: 422, code: 'unknown_feature_key', title: 'Unknown featureKey', detail: `Provide one of: ${HOLDING_FEATURE_KEYS.join(', ')}.` })
    }

    const { actor, farmId } = scoped
    // Whatever cannot be read as on or off changes nothing: a guess here starts or stops a workflow.
    const parsed = parseAssessmentInput(killSwitchFields, { ...body, enabled: body.enabled ?? request.get('enabled') })
    if (!parsed.ok || (parsed.input.enabled === undefined && parsed.input.globalKillSwitch === undefined)) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/security?farm=${farmId}&e=killswitch`, request)
      return openFarmProblemResponse({ status: 422, code: 'unreadable_switch', title: 'Switch state not given', detail: parsed.ok ? 'Provide enabled or globalKillSwitch, as true or false.' : parsed.error })
    }
    const { enabled, globalKillSwitch } = parsed.input
    if (globalKillSwitch !== undefined) {
      const isAdmin = actor.userId > 0
        ? await gates['access-admin']({ id: actor.userId, email: actor.email ?? '' } as never)
        : false
      if (!isAdmin) {
        return openFarmProblemResponse({
          status: 403,
          code: 'global_kill_switch_admin_only',
          title: 'Administrator role required',
          detail: 'Only platform administrators may toggle a global kill-switch.',
        })
      }
    }

    const policy = setHoldingFeaturePolicy(featureKey, {
      globalKillSwitch,
      holdingId: enabled !== undefined ? farmId : undefined,
      enabled,
    })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'security.feature_killswitch_updated',
      target: policy.featureKey,
      outcome: policy.globalKillSwitch || enabled === false ? 'warn' : 'allow',
      metadata: { globalKillSwitch: policy.globalKillSwitch, enabled },
    })
    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${farmId}&ok=killswitch`, request)
    const state = isHoldingFeatureEnabled(policy.featureKey, farmId)
    const scopedView = {
      featureKey: policy.featureKey,
      globalKillSwitch: policy.globalKillSwitch,
      enabled: state.enabled,
      updatedAt: policy.updatedAt,
    }
    return Response.json({ ok: true, data: scopedView }, { headers: scoped.headers })
  },
})

export const CanaryListAction = new Action({
  name: 'CanaryListAction',
  description: 'List active honey-token canary tripwires planted for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-canary-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({ ok: true, data: { canaries: listHoldingCanaries(scoped.farmId) } }, { headers: scoped.headers })
  },
})

const canaryFields = { placementLabel: need.string({ maxLength: 120 }) }
publishRequest('/api/security/canaries', canaryFields)

export const CanaryMintAction = new Action({
  name: 'CanaryMintAction',
  description: 'Mint an inert honey-token canary credential (of_canary_...) that alerts immediately if presented',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-canary-mint', 20).per('hour')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const parsed = parseAssessmentInput(canaryFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const minted = mintHoldingCanaryToken(scoped.farmId, parsed.input.placementLabel)
    return Response.json({ ok: true, data: minted }, { status: 201, headers: scoped.headers })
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

publishOperations('/api/security/break-glass', 'operation', {
  request: requiring(breakGlassFields, 'scope', 'reason'),
  approve: requiring(breakGlassFields, 'grantId'),
  revoke: requiring(breakGlassFields, 'grantId'),
})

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

export const NetworkThreatCheckAction = defineAssessment({
  name: 'NetworkThreatCheckAction',
  description: 'Evaluate trusted-proxy XFF extraction, CIDR allow/deny rules, and impossible-travel login risk',
  path: '/api/security/network-threat',
  limit: 'security-network-threat',
  fields: {
    clientIp: maybe.string({ maxLength: 64 }),
    xForwardedFor: maybe.string({ maxLength: 2000 }),
    trustedProxyCidrs: maybe.array(need.string({ maxLength: 64 }), { maxItems: 100 }),
    allowCidrs: maybe.array(need.string({ maxLength: 64 }), { maxItems: 100 }),
    denyCidrs: maybe.array(need.string({ maxLength: 64 }), { maxItems: 100 }),
    distinctAccountsFailedByIp15m: need.integer({ min: 0 }),
    distinctIpsFailedForAccount15m: need.integer({ min: 0 }),
    // Travel is judged from all five or reported as not assessed.
    prevLat: maybe.number({ min: -90, max: 90 }),
    prevLon: maybe.number({ min: -180, max: 180 }),
    currLat: maybe.number({ min: -90, max: 90 }),
    currLon: maybe.number({ min: -180, max: 180 }),
    minutesBetweenLogins: maybe.number({ min: 0 }),
  },
  evaluate: (input) => {
    const clientIp = input.xForwardedFor ? resolveRightmostUntrustedIp(input.xForwardedFor, input.trustedProxyCidrs) : input.clientIp
    if (!clientIp)
      throw new AssessmentRefusal('Required: clientIp or xForwardedFor.', ['clientIp'])
    return { clientIp, ipPolicy: evaluateHoldingIpAccess({ ...input, clientIp }), loginThreat: evaluateLoginAnomaly(input) }
  },
})

const splitFields = {
  secret: need.string({ maxLength: 4096 }),
  totalShares: need.integer({ min: 2, max: 32 }),
  threshold: need.integer({ min: 2, max: 32 }),
}

const combineFields = {
  shares: need.array(need.object({
    id: need.integer({ min: 1, max: 255 }),
    threshold: need.integer({ min: 2, max: 32 }),
    totalShares: maybe.integer({ min: 2, max: 32 }),
    commitmentHex: maybe.string(),
    dataHex: need.string({ maxLength: 8192 }),
  }), { minItems: 2, maxItems: 32 }),
}

publishOperations('/api/security/shamir-escrow', 'operation', { split: splitFields, combine: combineFields })

export const ShamirEscrowAction = new Action({
  name: 'ShamirEscrowAction',
  description: 'Split or reconstruct a holding recovery seed using GF(256) Shamir Secret Sharing (k-of-n)',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-shamir-escrow', 20).per('hour')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    if (scoped.actor.apiKeyId) {
      return openFarmProblemResponse({
        status: 403,
        code: 'shamir_human_session_required',
        title: 'Authenticated holding owner session required',
        detail: 'Shamir recovery key escrow operations require an authenticated human holding session.',
      })
    }

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['split', 'combine']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    const actor = String(scoped.actor.email ?? `user:${scoped.actor.userId}`)
    try {
      if (asked.input.operation === 'combine') {
        const parsed = parseAssessmentInput(combineFields, body)
        if (!parsed.ok)
          return assessmentRefusal(parsed)
        const { shares } = parsed.input
        const recovered = combineHoldingRecoveryShares(shares)
        recordHoldingAudit(scoped.farmId, {
          actor,
          action: 'security.shamir_combined',
          target: `holding:${scoped.farmId}`,
          outcome: 'warn',
          metadata: { shareCount: shares.length, recoveredLength: recovered.length },
        })
        return Response.json({ ok: true, data: { recoveredLength: recovered.length, recovered } }, { headers: scoped.headers })
      }
      const parsed = parseAssessmentInput(splitFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      // The secret is split exactly as sent: a space at its end is part of it.
      const shares = splitHoldingRecoveryKey(String(body.secret), parsed.input.totalShares, parsed.input.threshold)
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.shamir_split',
        target: `holding:${scoped.farmId}`,
        outcome: 'warn',
        metadata: { totalShares: shares.length, threshold: parsed.input.threshold },
      })
      return Response.json({ ok: true, data: { shares } }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return openFarmProblemResponse({
        status: 422,
        code: 'shamir_invalid_parameters',
        title: 'Shamir secret-sharing parameters invalid',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  },
})

export const AbacEvaluateAction = defineAssessment({
  name: 'AbacEvaluateAction',
  description: 'Evaluate explicit-deny holding ABAC policy and validate safe redirect URLs',
  path: '/api/security/abac-evaluate',
  limit: 'security-abac-eval',
  fields: {
    role: need.oneOf(['owner', 'manager', 'contractor', 'auditor', 'emergency_responder']),
    subjectFarmId: need.integer({ min: 1 }),
    resourceFarmId: need.integer({ min: 1 }),
    classification: need.oneOf(['public', 'internal', 'confidential', 'restricted_pii', 'critical_infra']),
    action: need.oneOf(['read', 'write', 'delete', 'emergency_halt', 'export_evidence']),
    // The policy denies where the answer turns on one of these and it was not sent.
    mfaVerified: maybe.boolean(),
    breakGlassActive: maybe.boolean(),
    insideGeofence: maybe.boolean(),
    legalHold: maybe.boolean(),
    localHour24: maybe.number({ min: 0, max: 24 }),
    redirectUrl: maybe.string({ maxLength: 2000 }),
  },
  evaluate: (input) => {
    const abac = evaluateHoldingAbac({
      subject: {
        role: input.role,
        farmId: input.subjectFarmId,
        mfaVerified: input.mfaVerified === true,
        breakGlassActive: input.breakGlassActive,
        insideGeofence: input.insideGeofence,
      },
      resource: { farmId: input.resourceFarmId, classification: input.classification, legalHold: input.legalHold },
      action: input.action,
      localHour24: input.localHour24,
    })
    return { abac, ...(input.redirectUrl ? { redirectCheck: validateHoldingRedirect(input.redirectUrl) } : {}) }
  },
})

const leaseFields = {
  prefix: need.string({ maxLength: 80 }),
  subjectId: need.string({ maxLength: 80 }),
  scope: need.string({ maxLength: 80 }),
  ttlSeconds: maybe.number({ min: 1, description: 'Held between 60 and 14400. 900 when left out' }),
}

publishOperations('/api/security/secret-leases', 'operation', { issue: leaseFields, revoke_prefix: { prefix: leaseFields.prefix } })

export const SecretLeaseAction = new Action({
  name: 'SecretLeaseAction',
  description: 'Issue ephemeral holding secret leases or bulk-revoke active leases by prefix',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-secret-leases', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'issue').trim()
    const actor = formatActorLabel(scoped.actor)
    if (op === 'revoke_prefix') {
      const prefix = String(body.prefix ?? '').trim()
      if (prefix.length < 2) {
        return Response.json({ ok: false, error: 'Revocation prefix must be at least 2 characters.' }, { status: 422, headers: scoped.headers })
      }
      const revokedCount = revokeHoldingLeasesByPrefix(scoped.farmId, prefix, actor)
      return Response.json({ ok: true, data: { revokedCount } }, { headers: scoped.headers })
    }

    if (op !== 'issue') {
      return Response.json({ ok: false, error: 'Unsupported lease operation; expected "issue" or "revoke_prefix".' }, { status: 422, headers: scoped.headers })
    }

    const parsed = parseAssessmentInput(leaseFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    if (parsed.input.prefix.length < 2)
      return Response.json({ ok: false, error: 'A lease prefix must be at least 2 characters.' }, { status: 422, headers: scoped.headers })

    const lease = issueHoldingSecretLease({ ...parsed.input, farmId: scoped.farmId, actor })
    return Response.json({ ok: true, data: lease }, { status: 201, headers: scoped.headers })
  },
})

/** A token is minted for the person and the limits that were named; a limit that is not a text is refused, not skipped. */
const macaroonFields = {
  subject: need.string({ maxLength: 32 }),
  caveats: need.array(need.string({ maxLength: 200 }), { minItems: 1, maxItems: 30 }),
}

const macaroonToken = need.json('The macaroon as it was minted')
publishOperations('/api/security/macaroon', 'operation', {
  mint: macaroonFields,
  attenuate: { token: macaroonToken, caveat: need.string() },
  verify: { token: macaroonToken, parcel: maybe.string(), action: maybe.string() },
  revoke: { identifier: need.string() },
})

export const MacaroonCapabilityAction = new Action({
  name: 'MacaroonCapabilityAction',
  description: 'Mint, offline-attenuate, verify, or revoke HMAC-chained holding contractor capability macaroons',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-macaroon', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'mint').trim()
    const actor = formatActorLabel(scoped.actor)

    try {
      if (op === 'attenuate') {
        if (!body.token || typeof body.caveat !== 'string' || !body.caveat.trim()) {
          return Response.json({ ok: false, error: 'Attenuation requires both "token" and non-empty "caveat".' }, { status: 422, headers: scoped.headers })
        }
        const tokenObj = body.token as HoldingMacaroon
        if (Number(tokenObj.farmId) !== scoped.farmId) {
          return Response.json({ ok: false, error: 'Cannot attenuate a macaroon belonging to another holding.' }, { status: 403, headers: scoped.headers })
        }
        const attenuated = attenuateHoldingMacaroon(tokenObj, body.caveat)
        return Response.json({ ok: true, data: attenuated }, { headers: scoped.headers })
      }

      if (op === 'verify') {
        if (!body.token) {
          return Response.json({ ok: false, error: 'Verification requires a "token" object.' }, { status: 422, headers: scoped.headers })
        }
        const result = verifyHoldingMacaroon(body.token as HoldingMacaroon, {
          farmId: scoped.farmId,
          parcel: body.parcel !== undefined ? String(body.parcel) : undefined,
          action: body.action !== undefined ? String(body.action) : undefined,
        })
        return Response.json({ ok: true, data: result }, { headers: scoped.headers })
      }

      if (op === 'revoke') {
        const identifier = String(body.identifier ?? '').trim()
        if (!identifier) {
          return Response.json({ ok: false, error: 'Revocation requires a macaroon "identifier".' }, { status: 422, headers: scoped.headers })
        }
        revokeHoldingMacaroon(scoped.farmId, identifier, actor)
        return Response.json({ ok: true, data: { revoked: true, identifier } }, { headers: scoped.headers })
      }

      if (op !== 'mint') {
        return Response.json({ ok: false, error: 'Unsupported macaroon operation; expected mint, attenuate, verify, or revoke.' }, { status: 422, headers: scoped.headers })
      }

      const parsed = parseAssessmentInput(macaroonFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      const { subject, caveats } = parsed.input
      const hasActionCaveat = caveats.some(c => /^action=[a-z0-9:_-]{1,64}$/i.test(c))
      if (!hasActionCaveat) {
        return Response.json(
          { ok: false, error: 'Minting a macaroon requires at least one explicit action=<scope> caveat.' },
          { status: 422, headers: scoped.headers },
        )
      }
      const minted = mintHoldingMacaroon({
        farmId: scoped.farmId,
        subject,
        caveats,
        actor,
      })
      return Response.json({ ok: true, data: minted }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return Response.json({ ok: false, error: err instanceof Error ? err.message : 'Invalid macaroon request.' }, { status: 422, headers: scoped.headers })
    }
  },
})

const sealFields = {
  plaintext: need.string({ maxLength: MAX_PLAINTEXT_BYTES }),
  kekId: maybe.string({ maxLength: 64 }),
  resourceLabel: maybe.string({ maxLength: 120 }),
}

publishOperations('/api/security/envelope-kms', 'operation', { seal: sealFields, open: { envelope: need.json('The envelope as it was sealed') } })

export const EnvelopeKmsAction = new Action({
  name: 'EnvelopeKmsAction',
  description: 'Seal or open AES-256-GCM holding evidence payloads using KEK/DEK envelope encryption',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-envelope-kms', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'seal').trim()
    const actor = formatActorLabel(scoped.actor)

    if (op === 'open') {
      if (!body.envelope || typeof body.envelope !== 'object') {
        return problemResponse(422, 'Missing envelope', 'Operation "open" requires an "envelope" ciphertext object.', scoped.headers)
      }
      const env = body.envelope as HoldingEnvelopeCiphertext
      if (env.farmId !== scoped.farmId) {
        return problemResponse(403, 'Holding mismatch', 'Envelope farmId does not match active holding.', scoped.headers)
      }
      try {
        const plaintext = openHoldingEvidenceEnvelope(env, { expectedFarmId: scoped.farmId, actor })
        return Response.json({ ok: true, data: { plaintext } }, { headers: scoped.headers })
      }
      catch (err) {
        return problemResponse(422, 'Decryption failed', err instanceof Error ? err.message : 'Unable to decrypt envelope.', scoped.headers)
      }
    }

    if (op !== 'seal') {
      return problemResponse(422, 'Invalid operation', 'Operation must be "seal" or "open".', scoped.headers)
    }

    const parsed = parseAssessmentInput(sealFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    try {
      // Sealed exactly as sent, spaces and line ends included.
      const envelope = sealHoldingEvidenceEnvelope({ ...parsed.input, plaintext: String(body.plaintext), farmId: scoped.farmId, actor })
      return Response.json({ ok: true, data: envelope }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return problemResponse(422, 'Encryption failed', err instanceof Error ? err.message : 'Unable to seal envelope.', scoped.headers)
    }
  },
})
