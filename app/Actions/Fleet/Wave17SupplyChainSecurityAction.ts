import type { RefrigerantType } from '../../Support/fleet/fgas-refrigerant'
import type { CoopBenchmarkBucket } from '../../Support/security/coop-privacy'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateBatterySwapPlan } from '../../Support/fleet/battery-swap-planner'
import { evaluateFGasCompliance } from '../../Support/fleet/fgas-refrigerant'
import { evaluateCalfColostrum } from '../../Support/herding/calf-colostrum'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { protectCooperativeBenchmarks } from '../../Support/security/coop-privacy'
import { attestArtifactSlsa, buildProjectCycloneDxSbom, verifyArtifactSlsa } from '../../Support/security/cra-sbom-slsa'
import { issueHoldingSecretLease, revokeHoldingLeasesByPrefix } from '../../Support/security/lease-ssrf'
import { requireScopedHolding } from '../../Support/session'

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

  async handle() {
    await rateLimit('security-sbom-export', 30).per('minute')
    const sbom = buildProjectCycloneDxSbom()
    return Response.json(sbom, {
      headers: {
        'Content-Type': 'application/vnd.cyclonedx+json; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = getBody(request)
    if (String(body.operation ?? 'attest') === 'verify') {
      const res = verifyArtifactSlsa({
        payloadBase64: String(body.payloadBase64 ?? ''),
        signatureBase64: String(body.signatureBase64 ?? ''),
        publicKeyPem: body.publicKeyPem ? String(body.publicKeyPem) : undefined,
        expectedContent: body.expectedContent !== undefined ? String(body.expectedContent) : undefined,
      })
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    const att = attestArtifactSlsa({
      artifactName: String(body.artifactName ?? 'compliance-pack.json'),
      artifactContent: String(body.artifactContent ?? '{}'),
      gitCommitSha: String(body.gitCommitSha ?? 'main'),
    })
    return Response.json({ ok: true, data: att }, { status: 201, headers: scoped.headers })
  },
})

export const CoopPrivacyBenchmarkAction = new Action({
  name: 'CoopPrivacyBenchmarkAction',
  description: 'Publish k-anonymized (k >= 5) and Laplace differentially-private cooperative farm benchmarks',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-coop-benchmarks', 60).per('minute')
    const body = getBody(request)
    const buckets: CoopBenchmarkBucket[] = Array.isArray(body.buckets)
      ? body.buckets
      : [{ regionGeohash5: 'u0x8q', metric: 'wheat_t_ha', distinctHoldings: 7, rawAverage: 8.3 }]
    const data = protectCooperativeBenchmarks(buckets, {
      minK: body.minK !== undefined ? Number(body.minK) : 5,
      epsilon: body.epsilon !== undefined ? Number(body.epsilon) : 1.0,
    })
    return Response.json({ ok: true, data })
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = getBody(request)
    const actor = String(scoped.actor.email ?? scoped.actor.userId)
    if (String(body.operation ?? 'issue') === 'revoke_prefix') {
      const revokedCount = revokeHoldingLeasesByPrefix(scoped.farmId, String(body.prefix ?? 'contractor'), actor)
      return Response.json({ ok: true, data: { revokedCount } }, { headers: scoped.headers })
    }

    const lease = issueHoldingSecretLease({
      farmId: scoped.farmId,
      prefix: String(body.prefix ?? 'contractor'),
      subjectId: String(body.subjectId ?? 'worker-1'),
      scope: String(body.scope ?? 'telemetry:write'),
      ttlSeconds: body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : 900,
      actor,
    })
    return Response.json({ ok: true, data: lease }, { status: 201, headers: scoped.headers })
  },
})

export default CalfColostrumAction
