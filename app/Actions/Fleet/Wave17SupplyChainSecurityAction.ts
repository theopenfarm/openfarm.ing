import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { assessmentRefusal, defineAssessment, jsonBodyOf, MAX_REQUEST_TEXT, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateBatterySwapPlan } from '../../Support/fleet/battery-swap-planner'
import { evaluateFGasCompliance, REFRIGERANT_TYPES } from '../../Support/fleet/fgas-refrigerant'
import { evaluateCalfColostrum } from '../../Support/herding/calf-colostrum'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { MAX_BENCHMARK_BUCKETS, protectCooperativeBenchmarks } from '../../Support/security/coop-privacy'
import { attestArtifactSlsa, buildProjectCycloneDxSbom, verifyArtifactSlsa } from '../../Support/security/cra-sbom-slsa'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { issueHoldingSecretLease, revokeHoldingLeasesByPrefix } from '../../Support/security/secret-leases'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

const attestFields = {
  artifactName: need.string({ maxLength: 255 }),
  artifactContent: need.string({ maxLength: MAX_REQUEST_TEXT }),
  gitCommitSha: need.string({ maxLength: 64 }),
}

const attestationCheckFields = {
  payloadBase64: need.string({ maxLength: MAX_REQUEST_TEXT }),
  signatureBase64: need.string({ maxLength: 256 }),
  expectedContent: maybe.string({ maxLength: MAX_REQUEST_TEXT }),
}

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

const leaseFields = {
  prefix: need.string({ maxLength: 80 }),
  subjectId: need.string({ maxLength: 80 }),
  scope: need.string({ maxLength: 80 }),
  ttlSeconds: maybe.number({ min: 1, description: 'Held between 60 and 14400. 900 when left out' }),
}

export const CalfColostrumAction = defineAssessment({
  name: 'CalfColostrumAction',
  description: 'Evaluate calf colostrum Brix/IgG passive transfer, weaning readiness, and TierSchNutztV calf housing',
  path: '/api/herding/calf-colostrum',
  limit: 'herding-calf-colostrum',
  fields: {
    calfBirthWeightKg: need.number({ min: 5, max: 120 }),
    colostrumBrixPct: need.number({ min: 0, max: 60 }),
    hoursSinceBirthAtFirstFeed: need.number({ min: 0, max: 240 }),
    firstFeedVolumeLiters: need.number({ min: 0, max: 20 }),
    calfAgeWeeks: need.number({ min: 0, max: 104 }),
    housedIndividually: need.boolean(),
    hutchOrPenAreaM2PerCalf: need.number({ min: 0, max: 1000 }),
    starterGrainIntakeKgPerDay: need.number({ min: 0, max: 50 }),
    liveWeightKg: maybe.number({ min: 5, max: 1000, description: 'Decides the floor of a group pen. Without it calves over 8 weeks are held to 1.8 m2' }),
  },
  evaluate: evaluateCalfColostrum,
})

export const BatterySwapPlannerAction = defineAssessment({
  name: 'BatterySwapPlannerAction',
  description: 'Size multi-drone LiPo battery packs, charger kW capacity, thermal cool-down, and ha/h throughput',
  path: '/api/fleet/battery-swap',
  limit: 'fleet-battery-swap',
  fields: {
    activeDroneCount: need.integer({ min: 1, max: 1000 }),
    flightTimeMinutes: need.number({ min: 1, max: 1440 }),
    swapOverheadMinutes: need.number({ min: 0, max: 1440 }),
    coolDownMinutesBeforeCharge: need.number({ min: 0, max: 1440 }),
    chargeTimeMinutes: need.number({ min: 1, max: 1440 }),
    packCapacityWh: need.number({ min: 1, max: 100_000 }),
    hectaresPerSortie: need.number({ min: 0, max: 10_000 }),
    availablePacksTotal: need.integer({ min: 0, max: 10_000 }),
    availableChargerKw: need.number({ min: 0, max: 10_000 }),
  },
  evaluate: evaluateBatterySwapPlan,
})

export const FGasComplianceAction = defineAssessment({
  name: 'FGasComplianceAction',
  description: 'Audit farm milk chillers and cold rooms under EU F-Gas Regulation (EU 2024/573)',
  path: '/api/fleet/fgas-compliance',
  limit: 'fleet-fgas',
  fields: {
    refrigerant: need.oneOf(REFRIGERANT_TYPES),
    chargeKg: need.number({ min: 0, max: 100_000 }),
    hermeticallySealed: need.boolean(),
    automaticLeakDetectionInstalled: need.boolean(),
    monthsSinceLastLeakCheck: need.number({ min: 0, max: 1200 }),
    planningVirginRefill: need.boolean(),
  },
  evaluate: evaluateFGasCompliance,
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

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'attest').trim()
    const actor = formatActorLabel(scoped.actor)

    if (op === 'verify') {
      // Never accept caller-supplied untrusted publicKeyPem; verify strictly against holding server key.
      const check = parseAssessmentInput(attestationCheckFields, body)
      if (!check.ok)
        return assessmentRefusal(check)
      const res = verifyArtifactSlsa({
        payloadBase64: check.input.payloadBase64,
        signatureBase64: check.input.signatureBase64,
        farmId: scoped.farmId,
        // Compared exactly as sent; an empty artifact is still something to compare with.
        expectedContent: typeof body.expectedContent === 'string' ? body.expectedContent : undefined,
      })
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    if (op !== 'attest') {
      return Response.json({ ok: false, error: 'Unsupported SLSA operation; expected "attest" or "verify".' }, { status: 422, headers: scoped.headers })
    }

    const parsed = parseAssessmentInput(attestFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    try {
      // Signed exactly as sent: a trailing newline is part of the artifact.
      const att = attestArtifactSlsa({ ...parsed.input, artifactContent: String(body.artifactContent), farmId: scoped.farmId })
      recordHoldingAudit(scoped.farmId, {
        actor,
        action: 'security.slsa.attest',
        target: parsed.input.artifactName.slice(0, 120),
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

    const parsed = parseAssessmentInput(benchmarkFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { buckets, ...privacy } = parsed.input
    const data = protectCooperativeBenchmarks(buckets, privacy)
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

export default CalfColostrumAction
