import type { StoredCommitment } from '../../Support/security/commit-reveal-lock'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { evaluatePumpHydraulics } from '../../Support/fleet/pump-hydraulics'
import { evaluateForageBalance } from '../../Support/herding/forage-balance'
import { evaluateSwineWelfare } from '../../Support/herding/swine-welfare'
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

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SwineWelfareAction = new Action({
  name: 'SwineWelfareAction',
  description: 'Evaluate EU Dir. 2008/120, German TierSchNutztV swine space/climate, and SchwHaltHygV ASF lock',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-swine-welfare', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSwineWelfare({
      pigCount: Number(body.pigCount ?? 240),
      avgLiveWeightKg: Number(body.avgLiveWeightKg ?? 82),
      usablePenAreaM2: Number(body.usablePenAreaM2 ?? 220),
      nh3Ppm: Number(body.nh3Ppm ?? 12),
      co2Ppm: Number(body.co2Ppm ?? 1900),
      h2sPpm: Number(body.h2sPpm ?? 0.5),
      organicEnrichmentProvided: body.organicEnrichmentProvided === true,
      strawOrRootingAccess: body.strawOrRootingAccess === true,
      schwarzWeissLockVerified: body.schwarzWeissLockVerified === true,
      visitorHoursSinceLastPigContact: Number(body.visitorHoursSinceLastPigContact ?? 72),
    })
    return Response.json({ ok: true, data })
  },
})

export const ForageBalanceAction = new Action({
  name: 'ForageBalanceAction',
  description: 'Calculate multi-month winter forage dry-matter reserve, days of cover, and feed purchase hedge',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-forage-balance', 60).per('minute')
    const body = getBody(request)
    const data = evaluateForageBalance({
      livestockUnitsGv: Number(body.livestockUnitsGv ?? 110),
      dmDemandKgPerGvPerDay: body.dmDemandKgPerGvPerDay !== undefined ? Number(body.dmDemandKgPerGvPerDay) : 14.5,
      daysUntilSpringTurnout: Number(body.daysUntilSpringTurnout ?? 140),
      grassSilageTonnesFresh: Number(body.grassSilageTonnesFresh ?? 380),
      grassSilageDmPct: body.grassSilageDmPct !== undefined ? Number(body.grassSilageDmPct) : undefined,
      maizeSilageTonnesFresh: Number(body.maizeSilageTonnesFresh ?? 320),
      maizeSilageDmPct: body.maizeSilageDmPct !== undefined ? Number(body.maizeSilageDmPct) : undefined,
      hayTonnesFresh: Number(body.hayTonnesFresh ?? 45),
      storageLossPct: body.storageLossPct !== undefined ? Number(body.storageLossPct) : 10,
      marketHayEurPerTonneDm: body.marketHayEurPerTonneDm !== undefined ? Number(body.marketHayEurPerTonneDm) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const PumpHydraulicsAction = new Action({
  name: 'PumpHydraulicsAction',
  description: 'Compute Hazen-Williams head loss, wire-to-water pump efficiency, and mainline pipe-burst detection',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-pump-hydraulics', 60).per('minute')
    const body = getBody(request)
    const data = evaluatePumpHydraulics({
      flowRateM3PerHour: Number(body.flowRateM3PerHour ?? 58),
      nominalFlowRateM3PerHour: Number(body.nominalFlowRateM3PerHour ?? 55),
      dischargePressureBar: Number(body.dischargePressureBar ?? 6.2),
      nominalPressureBar: Number(body.nominalPressureBar ?? 6.5),
      staticElevationHeadM: Number(body.staticElevationHeadM ?? 14),
      pipeLengthM: Number(body.pipeLengthM ?? 420),
      pipeInternalDiameterMm: Number(body.pipeInternalDiameterMm ?? 110),
      hazenWilliamsC: body.hazenWilliamsC !== undefined ? Number(body.hazenWilliamsC) : undefined,
      electricalInputKw: Number(body.electricalInputKw ?? 24),
    })
    return Response.json({ ok: true, data })
  },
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

export const NetworkThreatCheckAction = new Action({
  name: 'NetworkThreatCheckAction',
  description: 'Evaluate trusted-proxy XFF extraction, CIDR allow/deny rules, and impossible-travel login risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-network-threat', 60).per('minute')
    const body = getBody(request)
    const clientIp = body.xForwardedFor
      ? resolveRightmostUntrustedIp(String(body.xForwardedFor), Array.isArray(body.trustedProxyCidrs) ? body.trustedProxyCidrs.slice(0, 100).map(String) : undefined)
      : String(body.clientIp ?? '198.51.100.10')

    const ipPolicy = evaluateHoldingIpAccess({
      clientIp,
      allowCidrs: Array.isArray(body.allowCidrs) ? body.allowCidrs.slice(0, 100).map(String) : undefined,
      denyCidrs: Array.isArray(body.denyCidrs) ? body.denyCidrs.slice(0, 100).map(String) : undefined,
    })
    const loginThreat = evaluateLoginAnomaly({
      distinctAccountsFailedByIp15m: Number(body.distinctAccountsFailedByIp15m ?? 0),
      distinctIpsFailedForAccount15m: Number(body.distinctIpsFailedForAccount15m ?? 0),
      prevLat: body.prevLat !== undefined ? Number(body.prevLat) : undefined,
      prevLon: body.prevLon !== undefined ? Number(body.prevLon) : undefined,
      currLat: body.currLat !== undefined ? Number(body.currLat) : undefined,
      currLon: body.currLon !== undefined ? Number(body.currLon) : undefined,
      minutesBetweenLogins: body.minutesBetweenLogins !== undefined ? Number(body.minutesBetweenLogins) : undefined,
    })
    return Response.json({ ok: true, data: { clientIp, ipPolicy, loginThreat } })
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

    const body = getBody(request)
    if (String(body.operation ?? 'sign') === 'verify') {
      const res = verifyEdgeEntitlement(String(body.token ?? ''), {
        expectedFarmId: scoped.farmId,
        expectedHardwareId: body.expectedHardwareId ? String(body.expectedHardwareId) : undefined,
        requiredFeature: body.requiredFeature ? String(body.requiredFeature) : undefined,
      })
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

    const ALLOWED_EDGE_FEATURES = new Set([
      'herding',
      'perimeter_patrol',
      'thermal_rescue',
      'fence_monitor',
      'weather_telemetry',
      'island_mode',
      'agronomy_scouting',
    ])
    const ALLOWED_TIERS = new Set(['starter', 'pro', 'cooperative'])
    const requestedTier = String(body.tier ?? 'pro')
    const tier = (ALLOWED_TIERS.has(requestedTier) ? requestedTier : 'pro') as 'starter' | 'pro' | 'cooperative' | 'enterprise'
    const rawFeatures = Array.isArray(body.features)
      ? body.features.map(f => String(f).trim()).filter(f => ALLOWED_EDGE_FEATURES.has(f))
      : ['herding', 'perimeter_patrol']
    const features = rawFeatures.length > 0 ? [...new Set(rawFeatures)].slice(0, 16) : ['herding', 'perimeter_patrol']

    const rawValidDays = Number(body.validDays ?? 90)
    const validDays = Number.isFinite(rawValidDays) ? Math.max(1, Math.min(365, Math.floor(rawValidDays))) : 90
    const hardwareId = String(body.hardwareId ?? '').trim().slice(0, 64)
    if (!hardwareId) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_hardware_id',
        title: 'Invalid hardwareId',
        detail: 'Provide a non-empty enrolled hardwareId for edge entitlement minting.',
      })
    }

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

    const body = getBody(request)
    const actor = formatActorLabel(scoped.actor)
    if (String(body.operation ?? 'lock') === 'reveal') {
      const res = revealHoldingCommitment({
        farmId: scoped.farmId,
        commitmentId: String(body.commitmentId ?? ''),
        saltHex: String(body.saltHex ?? ''),
        payload: body.payload ?? {},
        actor,
      })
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

    const locked = lockHoldingCommitment({
      farmId: scoped.farmId,
      label: String(body.label ?? 'Pre-flight mission commitment'),
      category: (body.category ?? 'mission_plan') as StoredCommitment['category'],
      payload: body.payload ?? {},
      actor,
    })
    return Response.json({ ok: true, data: locked }, { status: 201, headers: scoped.headers })
  },
})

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

    const body = getBody(request)
    const auditChain = verifyHoldingAuditChain(scoped.farmId)
    const activeEdgeDevices = listEdgeDevices(scoped.farmId).filter(d => d.status === 'active')
    const rawPremium = Number(body.annualPremiumEur ?? 14_500)
    const data = evaluateInsuranceActuarialPosture({
      farmId: scoped.farmId,
      annualPremiumEur: Number.isFinite(rawPremium) && rawPremium >= 0 ? rawPremium : 0,
      perimeterFusionActive: Boolean(body.perimeterFusionActive),
      hashChainedAuditVerified: auditChain.valid && auditChain.count > 0,
      mtlsDockPinningEnabled: activeEdgeDevices.length > 0,
      canBusReadOnlyDiode: Boolean(body.canBusReadOnlyDiode),
      loneWorkerDeadManEnabled: Boolean(body.loneWorkerDeadManEnabled),
      wildfireMonitoringActive: Boolean(body.wildfireMonitoringActive),
      biosecurityLockActive: Boolean(body.biosecurityLockActive),
      coldStorageTelemetryActive: Boolean(body.coldStorageTelemetryActive),
      floodPumpsRedundant: Boolean(body.floodPumpsRedundant),
      offlineIslandBackupReady: Boolean(body.offlineIslandBackupReady),
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export default SwineWelfareAction
