import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { auditRegulatoryPolicySunsets } from '../../Commands/OpsSunsetAudit'
import { gates } from '../../Gates'
import { assessmentRefusal, jsonBodyOf, MAX_REQUEST_TEXT, maybe, need, parseAssessmentInput, publishOperations, publishRequest } from '../../Support/assessment'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { CHAOS_DRILL_SCENARIOS, runCyberPhysicalChaosDrill } from '../../Support/security/chaos-drill'
import { attestArtifactSlsa, buildProjectCycloneDxSbom, verifyArtifactSlsa } from '../../Support/security/cra-sbom-slsa'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { snapshotCriticalConfigFim } from '../../Support/security/log-fim-guard'
import { evaluatePlatformSlo } from '../../Support/security/slo-quota'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

export const SloQuotaStatusAction = new Action({
  name: 'SloQuotaStatusAction',
  description: 'Inspect platform SLO error-budget burn rate',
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
      },
    }, { headers: scoped.headers })
  },
})

export const FimSnapshotAction = new Action({
  name: 'FimSnapshotAction',
  description: 'Return SHA-256 File-Integrity Monitor (FIM) digests of critical security configs and middleware',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-fim-status', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response
    const isAdmin = await gates['access-admin']((scoped.actor.userId > 0 ? { id: scoped.actor.userId } : null) as any).catch(() => false)
    if (!isAdmin) {
      return openFarmProblemResponse({
        status: 403,
        code: 'admin_role_required',
        title: 'Administrator role required',
        detail: 'File-Integrity Monitor snapshots are restricted to platform administrators.',
      })
    }
    return Response.json({ ok: true, data: snapshotCriticalConfigFim() }, { headers: scoped.headers })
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

publishOperations('/api/security/slsa-attest', 'operation', { attest: attestFields, verify: attestationCheckFields })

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

const chaosDrillFields = {
  scenario: need.oneOf(CHAOS_DRILL_SCENARIOS),
  optInConfirmed: need.boolean(),
  // Each is what one scenario falls back on. Left out, that scenario is reported as not assessed.
  hasSecondaryImu: maybe.boolean(),
  hasHeartbeatDeadMan: maybe.boolean(),
  hasLocalFailSafeCache: maybe.boolean(),
  upsRuntimeMinutes: maybe.number({ min: 0, max: 100_000 }),
}

publishRequest('/api/security/chaos-drill', chaosDrillFields)

export const ChaosDrillAction = new Action({
  name: 'ChaosDrillAction',
  description: 'Execute an opt-in deterministic cyber-physical chaos readiness drill (GNSS spoof, C2 latency, weather 503, UPS brownout)',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-chaos-drill', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const parsed = parseAssessmentInput(chaosDrillFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const data = runCyberPhysicalChaosDrill({ ...parsed.input, farmId: scoped.farmId, actor: formatActorLabel(scoped.actor) })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export const PolicySunsetStatusAction = new Action({
  name: 'PolicySunsetStatusAction',
  description: 'Inspect RFC 8594 API and EU regulatory policy sunset deadlines (EU CRA, EU AI Act, F-Gas, TLS)',
  method: 'GET',

  async handle() {
    await rateLimit('security-policy-sunsets', 60).per('minute')
    const report = auditRegulatoryPolicySunsets()
    return Response.json({ ok: true, data: report }, {
      headers: {
        'Cache-Control': 'public, max-age=300',
      },
    })
  },
})
