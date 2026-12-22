import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluatePumpHydraulics } from '../../Support/fleet/pump-hydraulics'
import { evaluateForageBalance } from '../../Support/herding/forage-balance'
import { evaluateSwineWelfare, PIG_OUTDOOR_ACCESS } from '../../Support/herding/swine-welfare'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { lockHoldingCommitment, revealHoldingCommitment } from '../../Support/security/commit-reveal-lock'
import { listEdgeDevices } from '../../Support/security/edge-enrollment'
import { signEdgeEntitlement, verifyEdgeEntitlement } from '../../Support/security/edge-entitlements'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit, verifyHoldingAuditChain } from '../../Support/security/holding-audit'
import { evaluateInsuranceActuarialPosture } from '../../Support/security/insurance-actuarial'
import { buildHoldingAuditMerkleAnchor } from '../../Support/security/merkle-audit'
import { evaluateHoldingIpAccess, evaluateLoginAnomaly, resolveRightmostUntrustedIp } from '../../Support/security/network-threat-guard'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

/** An offline licence is signed for what was asked, never for a stand-in tier or feature list. */
const entitlementFields = {
  hardwareId: need.string({ maxLength: 64 }),
  tier: need.oneOf(['starter', 'pro', 'cooperative']),
  features: need.array(need.oneOf(['herding', 'perimeter_patrol', 'thermal_rescue', 'fence_monitor', 'weather_telemetry', 'island_mode', 'agronomy_scouting']), { minItems: 1, maxItems: 7 }),
  validDays: need.integer({ min: 1, max: 365 }),
}

const entitlementCheckFields = {
  token: need.string({ maxLength: 8192 }),
  expectedHardwareId: maybe.string({ maxLength: 64 }),
  requiredFeature: maybe.string({ maxLength: 64 }),
}

const commitmentFields = {
  label: need.string({ maxLength: 120 }),
  category: need.oneOf(['mission_plan', 'yield_estimate', 'sealed_tender', 'inspection']),
  payload: need.json('The document to commit to, as text or an object'),
}

const revealFields = {
  commitmentId: need.string(),
  saltHex: need.string(),
  payload: need.json('The document as committed'),
}

function isCommittable(payload: unknown): payload is string | Record<string, unknown> {
  return typeof payload === 'string' || (typeof payload === 'object' && payload !== null)
}

export const SwineWelfareAction = defineAssessment({
  name: 'SwineWelfareAction',
  description: 'Evaluate EU Dir. 2008/120, German TierSchNutztV swine space/climate, and SchwHaltHygV ASF lock',
  path: '/api/herding/swine-welfare',
  limit: 'herding-swine-welfare',
  fields: {
    pigCount: need.integer({ min: 1, max: 1_000_000 }),
    avgLiveWeightKg: need.number({ min: 1, max: 500 }),
    usablePenAreaM2: need.number({ min: 0.1, max: 1_000_000 }),
    nh3Ppm: need.number({ min: 0, max: 1000 }),
    co2Ppm: need.number({ min: 0, max: 100_000 }),
    h2sPpm: need.number({ min: 0, max: 1000 }),
    organicEnrichmentProvided: need.boolean(),
    strawOrRootingAccess: need.boolean(),
    schwarzWeissLockVerified: need.boolean(),
    visitorHoursSinceLastPigContact: need.number({ min: 0, max: 100_000 }),
    // Left out, the housing form counts neither a run nor an organic certificate.
    outdoorAccess: maybe.oneOf(PIG_OUTDOOR_ACCESS),
    runAreaM2: maybe.number({ min: 0, max: 1_000_000 }),
    organicCertified: maybe.boolean(),
  },
  evaluate: evaluateSwineWelfare,
})

export const ForageBalanceAction = defineAssessment({
  name: 'ForageBalanceAction',
  description: 'Calculate multi-month winter forage dry-matter reserve, days of cover, and feed purchase hedge',
  path: '/api/herding/forage-balance',
  limit: 'herding-forage-balance',
  fields: {
    livestockUnitsGv: need.number({ min: 0.1, max: 100_000 }),
    dmDemandKgPerGvPerDay: need.number({ min: 1, max: 40 }),
    daysUntilSpringTurnout: need.integer({ min: 1, max: 366 }),
    grassSilageTonnesFresh: need.number({ min: 0, max: 1_000_000 }),
    grassSilageDmPct: need.number({ min: 1, max: 100 }),
    maizeSilageTonnesFresh: need.number({ min: 0, max: 1_000_000 }),
    maizeSilageDmPct: need.number({ min: 1, max: 100 }),
    hayTonnesFresh: need.number({ min: 0, max: 1_000_000 }),
    storageLossPct: need.number({ min: 0, max: 50 }),
    marketHayEurPerTonneDm: maybe.number({ min: 0, max: 10_000, description: 'Without it a shortfall is not priced' }),
  },
  evaluate: evaluateForageBalance,
})

export const PumpHydraulicsAction = defineAssessment({
  name: 'PumpHydraulicsAction',
  description: 'Compute Hazen-Williams head loss, wire-to-water pump efficiency, and mainline pipe-burst detection',
  path: '/api/fleet/pump-hydraulics',
  limit: 'fleet-pump-hydraulics',
  fields: {
    flowRateM3PerHour: need.number({ min: 0, max: 50_000 }),
    nominalFlowRateM3PerHour: need.number({ min: 0.1, max: 50_000 }),
    dischargePressureBar: need.number({ min: 0, max: 100 }),
    nominalPressureBar: need.number({ min: 0.1, max: 100 }),
    staticElevationHeadM: need.number({ min: -1000, max: 1000 }),
    pipeLengthM: need.number({ min: 1, max: 100_000 }),
    pipeInternalDiameterMm: need.number({ min: 10, max: 3000 }),
    hazenWilliamsC: maybe.number({ min: 40, max: 180, description: 'Pipe roughness, used only for the friction figures. 140 (new plastic pipe) when left out' }),
    electricalInputKw: need.number({ min: 0.1, max: 10_000 }),
  },
  evaluate: evaluatePumpHydraulics,
})

export const MerkleAuditAnchorAction = new Action({
  name: 'MerkleAuditAnchorAction',
  description: 'Compute SHA-256 Merkle root and O(log N) inclusion proof over holding security audit entries',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-merkle-anchor', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response
    const limit = Number(request.get('limit') ?? 100)
    const data = buildHoldingAuditMerkleAnchor(scoped.farmId, Number.isFinite(limit) ? limit : 100)
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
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

export const EdgeEntitlementAction = new Action({
  name: 'EdgeEntitlementAction',
  description: 'Sign or verify offline Ed25519 hardware-bound drone and dock capability entitlement tokens',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-edge-entitlements', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['sign', 'verify']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    if (asked.input.operation === 'verify') {
      const check = parseAssessmentInput(entitlementCheckFields, body)
      if (!check.ok)
        return assessmentRefusal(check)
      const { token, ...expected } = check.input
      const res = verifyEdgeEntitlement(token, { ...expected, expectedFarmId: scoped.farmId })
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    if (scoped.actor.apiKeyId || scoped.actor.userId <= 0) {
      return openFarmProblemResponse({
        status: 403,
        code: 'entitlement_human_admin_required',
        title: 'Platform admin session required for edge entitlement signing',
        detail: 'Machine API keys cannot mint platform-signed edge capability entitlements.',
      })
    }

    const isAdmin = await gates['access-admin']({ id: scoped.actor.userId, email: scoped.actor.email ?? '' } as any)
    if (!isAdmin) {
      return openFarmProblemResponse({
        status: 403,
        code: 'entitlement_admin_required',
        title: 'Admin privilege required to mint edge capability entitlements',
        detail: 'Offline capability licenses can only be minted by authorized platform administrators.',
      })
    }

    const parsed = parseAssessmentInput(entitlementFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { hardwareId, tier, validDays } = parsed.input
    const features = [...new Set(parsed.input.features)]

    const enrolledDevices = listEdgeDevices(scoped.farmId).filter(d => d.status === 'active')
    const matchedDevice = enrolledDevices.find(d => d.deviceId === hardwareId)
    if (!matchedDevice) {
      return openFarmProblemResponse({
        status: 422,
        code: 'hardware_not_enrolled',
        title: 'Hardware device not enrolled on holding',
        detail: `No active enrolled edge device matches hardwareId "${hardwareId}" on holding #${scoped.farmId}.`,
      })
    }

    const now = Date.now()
    const payload = {
      farmId: scoped.farmId,
      hardwareId,
      tier,
      features,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + validDays * 86_400_000).toISOString(),
      issuer: 'openfarm.ing',
    }
    let token: string
    try {
      token = signEdgeEntitlement(payload)
    }
    catch (err) {
      return openFarmProblemResponse({
        status: 503,
        code: 'entitlement_signing_unavailable',
        title: 'Edge entitlement signing key unavailable',
        detail: err instanceof Error ? err.message : 'Entitlement signing key not configured.',
      })
    }
    recordHoldingAudit(scoped.farmId, {
      actor: String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`)),
      action: 'security.edge_entitlement_minted',
      target: hardwareId,
      outcome: 'allow',
      metadata: { tier, features, validDays },
    })
    return Response.json({ ok: true, data: { token, payload } }, { status: 201, headers: scoped.headers })
  },
})

export const CommitRevealAction = new Action({
  name: 'CommitRevealAction',
  description: 'Lock a SHA-256 cryptographic commitment or verify a commit-reveal proof for mission plans and sealed bids',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-commit-reveal', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['lock', 'reveal']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    const actor = formatActorLabel(scoped.actor)
    if (asked.input.operation === 'reveal') {
      // Refused before it is compared, so an incomplete reveal does not count as a failed attempt.
      const reveal = parseAssessmentInput(revealFields, body)
      if (!reveal.ok)
        return assessmentRefusal(reveal)
      if (!isCommittable(reveal.input.payload))
        return assessmentRefusal({ error: 'payload must be text or an object.', invalidFields: { payload: 'text or an object' } })
      const res = revealHoldingCommitment({ ...reveal.input, payload: reveal.input.payload, farmId: scoped.farmId, actor })
      if (!res.ok) {
        return openFarmProblemResponse({
          status: res.alreadyRevealed ? 409 : 404,
          code: res.alreadyRevealed ? 'commitment_already_revealed' : 'commitment_not_found',
          title: res.alreadyRevealed ? 'Commitment already revealed' : 'Commitment record not found',
          detail: res.error ?? 'Unknown commitment.',
        })
      }
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    const parsed = parseAssessmentInput(commitmentFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    if (!isCommittable(parsed.input.payload))
      return assessmentRefusal({ error: 'payload must be text or an object.', invalidFields: { payload: 'text or an object' } })
    const locked = lockHoldingCommitment({ ...parsed.input, payload: parsed.input.payload, farmId: scoped.farmId, actor })
    return Response.json({ ok: true, data: locked }, { status: 201, headers: scoped.headers })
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

export default SwineWelfareAction
