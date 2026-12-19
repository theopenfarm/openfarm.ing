import type { RefrigerantType } from '../../Support/fleet/fgas-refrigerant'
import type { CoopBenchmarkBucket } from '../../Support/security/coop-privacy'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { evaluateBatterySwapPlan } from '../../Support/fleet/battery-swap-planner'
import { evaluateFGasCompliance } from '../../Support/fleet/fgas-refrigerant'
import { evaluateCalfColostrum } from '../../Support/herding/calf-colostrum'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { protectCooperativeBenchmarks } from '../../Support/security/coop-privacy'
import { attestArtifactSlsa, buildProjectCycloneDxSbom, verifyArtifactSlsa } from '../../Support/security/cra-sbom-slsa'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { issueHoldingSecretLease, revokeHoldingLeasesByPrefix } from '../../Support/security/lease-ssrf'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const CalfColostrumAction = new Action({
  name: 'CalfColostrumAction',
  description: 'Evaluate calf colostrum Brix/IgG passive transfer, weaning readiness, and TierSchNutztV calf housing',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-calf-colostrum', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCalfColostrum({
      calfBirthWeightKg: Number(body.calfBirthWeightKg ?? 42),
      colostrumBrixPct: Number(body.colostrumBrixPct ?? 24),
      hoursSinceBirthAtFirstFeed: Number(body.hoursSinceBirthAtFirstFeed ?? 2.5),
      firstFeedVolumeLiters: Number(body.firstFeedVolumeLiters ?? 4.0),
      calfAgeWeeks: Number(body.calfAgeWeeks ?? 6),
      housedIndividually: Boolean(body.housedIndividually),
      hutchOrPenAreaM2PerCalf: Number(body.hutchOrPenAreaM2PerCalf ?? 1.8),
      starterGrainIntakeKgPerDay: Number(body.starterGrainIntakeKgPerDay ?? 1.2),
    })
    return Response.json({ ok: true, data })
  },
})

export const BatterySwapPlannerAction = new Action({
  name: 'BatterySwapPlannerAction',
  description: 'Size multi-drone LiPo battery packs, charger kW capacity, thermal cool-down, and ha/h throughput',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-battery-swap', 60).per('minute')
    const body = getBody(request)
    const data = evaluateBatterySwapPlan({
      activeDroneCount: Number(body.activeDroneCount ?? 2),
      flightTimeMinutes: Number(body.flightTimeMinutes ?? 24),
      swapOverheadMinutes: Number(body.swapOverheadMinutes ?? 4),
      coolDownMinutesBeforeCharge: body.coolDownMinutesBeforeCharge !== undefined ? Number(body.coolDownMinutesBeforeCharge) : 15,
      chargeTimeMinutes: Number(body.chargeTimeMinutes ?? 40),
      packCapacityWh: Number(body.packCapacityWh ?? 980),
      hectaresPerSortie: Number(body.hectaresPerSortie ?? 14),
      availablePacksTotal: Number(body.availablePacksTotal ?? 6),
      availableChargerKw: Number(body.availableChargerKw ?? 6),
    })
    return Response.json({ ok: true, data })
  },
})

export const FGasComplianceAction = new Action({
  name: 'FGasComplianceAction',
  description: 'Audit farm milk chillers and cold rooms under EU F-Gas Regulation (EU 2024/573)',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-fgas', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFGasCompliance({
      refrigerant: (body.refrigerant ?? 'R449A') as RefrigerantType,
      chargeKg: Number(body.chargeKg ?? 18),
      hermeticallySealed: Boolean(body.hermeticallySealed),
      automaticLeakDetectionInstalled: Boolean(body.automaticLeakDetectionInstalled),
      monthsSinceLastLeakCheck: Number(body.monthsSinceLastLeakCheck ?? 7),
      planningVirginRefill: Boolean(body.planningVirginRefill),
    })
    return Response.json({ ok: true, data })
  },
})

export const SbomExportAction = new Action({
  name: 'SbomExportAction',
  description: 'Export EU Cyber Resilience Act (CRA) CycloneDX v1.5 JSON Software Bill of Materials',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-sbom-export', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response
    if (scoped.actor.apiKeyId || scoped.actor.userId <= 0 || !(await gates['access-admin']({ id: scoped.actor.userId, email: scoped.actor.email ?? '' } as any))) {
      return Response.json(
        { ok: false, code: 'admin_required', message: 'Platform administrator privilege is required to export the server SBOM inventory.' },
        { status: 403, headers: scoped.headers },
      )
    }

    const sbom = buildProjectCycloneDxSbom()
    return Response.json(sbom, {
      headers: {
        ...scoped.headers,
        'Content-Type': 'application/vnd.cyclonedx+json; charset=utf-8',
        'Cache-Control': 'private, no-store',
      },
    })
  },
})

export const SlsaAttestAction = new Action({
  name: 'SlsaAttestAction',
  description: 'Create or verify Ed25519 in-toto / SLSA v1.0 build provenance attestations',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-slsa-attest', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = getBody(request)
    const op = String(body.operation ?? 'attest').trim()
    const actor = formatActorLabel(scoped.actor)

    if (op === 'verify') {
      // Never accept caller-supplied untrusted publicKeyPem; verify strictly against holding server key.
      const res = verifyArtifactSlsa({
        payloadBase64: String(body.payloadBase64 ?? ''),
        signatureBase64: String(body.signatureBase64 ?? ''),
        farmId: scoped.farmId,
        expectedContent: body.expectedContent !== undefined ? String(body.expectedContent) : undefined,
      })
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    if (op !== 'attest') {
      return Response.json({ ok: false, error: 'Unsupported SLSA operation; expected "attest" or "verify".' }, { status: 422, headers: scoped.headers })
    }

    try {
      const att = attestArtifactSlsa({
        artifactName: String(body.artifactName ?? 'compliance-pack.json'),
        artifactContent: String(body.artifactContent ?? '{}'),
        gitCommitSha: String(body.gitCommitSha ?? 'main'),
        farmId: scoped.farmId,
      })
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.slsa.attest',
        target: String(body.artifactName ?? 'compliance-pack.json').slice(0, 120),
        outcome: 'allow',
        metadata: { subjectSha256Prefix: att.subjectSha256.slice(0, 16) },
      })
      return Response.json({ ok: true, data: att }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return Response.json({ ok: false, error: err instanceof Error ? err.message : 'Unable to attest SLSA artifact.' }, { status: 422, headers: scoped.headers })
    }
  },
})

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

    const body = getBody(request)
    const buckets: CoopBenchmarkBucket[] = Array.isArray(body.buckets)
      ? body.buckets.slice(0, 100)
      : [{ regionGeohash5: 'u0x8q', metric: 'wheat_t_ha', distinctHoldings: 7, rawAverage: 8.3 }]
    const data = protectCooperativeBenchmarks(buckets, {
      minK: body.minK !== undefined ? Number(body.minK) : 5,
      epsilon: body.epsilon !== undefined ? Number(body.epsilon) : 1.0,
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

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

    const body = getBody(request)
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

    const ttlSeconds = body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : 900
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
      return Response.json({ ok: false, error: 'ttlSeconds must be a positive finite number.' }, { status: 422, headers: scoped.headers })
    }

    const lease = issueHoldingSecretLease({
      farmId: scoped.farmId,
      prefix: String(body.prefix ?? 'contractor').trim() || 'contractor',
      subjectId: String(body.subjectId ?? 'worker-1').trim() || 'worker-1',
      scope: String(body.scope ?? 'telemetry:write').trim() || 'telemetry:write',
      ttlSeconds,
      actor,
    })
    return Response.json({ ok: true, data: lease }, { status: 201, headers: scoped.headers })
  },
})

export default CalfColostrumAction
