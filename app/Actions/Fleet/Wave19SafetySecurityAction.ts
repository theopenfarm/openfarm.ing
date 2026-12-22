import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { auditRegulatoryPolicySunsets } from '../../Commands/OpsSunsetAudit'
import { assessmentRefusal, defineAssessment, jsonBodyOf, MAX_REQUEST_TEXT, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateFuelTankAwsv, TANK_INSTALLATIONS, WATER_PROTECTION_ZONES } from '../../Support/fleet/fuel-tank-awsv'
import { evaluateTransitionCowDcad } from '../../Support/herding/transition-cow-dcad'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import {
  buildSignedChunkedArtifactManifest,
  getHoldingDetachedJwsPublicKey,
  MAX_CHUNK_SIZE_BYTES,
  signHoldingDetachedJws,
  verifyHoldingDetachedJws,
} from '../../Support/security/detached-jws-manifest'
import { getEnrolledDevice } from '../../Support/security/edge-enrollment'
import {
  evaluateEdgeDeviceAttestation,
  getHoldingAttestationPolicy,
  pseudonymizeFarmIdentifier,
  setHoldingAttestationPolicy,
} from '../../Support/security/fpe-attestation'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

const jwsVerifyFields = {
  detachedJws: need.string({ maxLength: 8192 }),
  payload: need.string({ maxLength: MAX_REQUEST_TEXT }),
}

const jwsSignFields = {
  payload: need.string({ maxLength: MAX_REQUEST_TEXT }),
  typ: maybe.string({ maxLength: 80 }),
  target: maybe.string({ maxLength: 120 }),
}

const manifestFields = {
  filename: need.string({ maxLength: 255 }),
  data: need.string({ maxLength: MAX_REQUEST_TEXT }),
  chunkSizeBytes: maybe.integer({ min: 1024, max: MAX_CHUNK_SIZE_BYTES, description: '262144 when left out' }),
}

const attestationPolicyFields = {
  minFirmwareVersion: need.string({ maxLength: 64 }),
  allowedMeasurementsSha256: need.array(need.string({ maxLength: 128 }), { maxItems: 64 }),
  // Both are required of every device unless the owner says otherwise.
  requireSecureBoot: maybe.boolean(),
  requireDebugPortLocked: maybe.boolean(),
  maxAttestationAgeMs: maybe.integer({ min: 10_000, max: 86_400_000, description: '300000 when left out' }),
}

const attestationClaimFields = {
  deviceId: need.string(),
  firmwareVersion: need.string({ maxLength: 64 }),
  measurementSha256: need.string({ maxLength: 128 }),
  secureBootEnabled: need.boolean(),
  debugPortLocked: need.boolean(),
  attestedAtMs: need.number({ min: 1 }),
  signatureBase64: need.string({ maxLength: 256 }),
}

const pseudonymFields = {
  identifier: need.string({ maxLength: 128 }),
  preservePrefixLength: maybe.integer({ min: 0, max: 6 }),
}

export const TransitionCowDcadAction = defineAssessment({
  name: 'TransitionCowDcadAction',
  description: 'Evaluate close-up dry-cow DCAD anion balance, milk-fever (Milchfieber) risk, and post-calving BHB ketosis',
  path: '/api/herding/transition-cow',
  limit: 'herding-transition-cow',
  fields: {
    groupName: maybe.string(),
    rationSodiumPctDm: need.number({ min: 0, max: 20 }),
    rationPotassiumPctDm: need.number({ min: 0, max: 20 }),
    rationChloridePctDm: need.number({ min: 0, max: 20 }),
    rationSulfurPctDm: need.number({ min: 0, max: 20 }),
    meanBloodBhbMmolL: need.number({ min: 0, max: 50 }),
    bodyConditionScore1To5: need.number({ min: 1, max: 5 }),
  },
  evaluate: input => evaluateTransitionCowDcad({ ...input, groupName: input.groupName ?? '' }),
})

export const FuelTankAwsvAction = defineAssessment({
  name: 'FuelTankAwsvAction',
  description: 'Audit farm diesel, heating oil, and AdBlue tank bunding and inspection cadence under German AwSV (WGK 2)',
  path: '/api/fleet/fuel-tank-awsv',
  limit: 'fleet-fuel-tank-awsv',
  fields: {
    tankId: maybe.string(),
    dieselVolumeLiters: need.number({ min: 1, max: 100_000_000 }),
    doubleWalledWithLeakDetector: need.boolean(),
    retentionBundVolumeLiters: need.number({ min: 0, max: 100_000_000 }),
    waterProtectionZone: need.oneOf(WATER_PROTECTION_ZONES),
    installation: need.oneOf(TANK_INSTALLATIONS),
    monthsSinceExpertInspection: maybe.number({ min: 0, max: 1200, description: 'Leave out when no inspection is on record: one that is due then counts as overdue' }),
    adBlueStorageTempC: maybe.number({ min: -60, max: 80, description: 'Without it AdBlue is reported as not assessed' }),
  },
  evaluate: input => evaluateFuelTankAwsv({ ...input, tankId: input.tankId ?? '' }),
})

export const DetachedJwsManifestAction = new Action({
  name: 'DetachedJwsManifestAction',
  description: 'Sign or verify RFC 7797 Ed25519 detached JWS payloads and SHA-256 chunked survey/ISOXML manifests',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-detached-jws', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'manifest').trim()
    const actor = formatActorLabel(scoped.actor)

    // Payloads are signed and compared exactly as sent, so they are read from the body itself.
    try {
      if (op === 'verify') {
        const check = parseAssessmentInput(jwsVerifyFields, body)
        if (!check.ok)
          return assessmentRefusal(check)
        // Resolve verification public key strictly from server holding store (never trust caller-supplied PEM)
        const trustedPubKey = getHoldingDetachedJwsPublicKey(scoped.farmId)
        if (!trustedPubKey) {
          return Response.json({ ok: true, data: { valid: false, reason: 'No detached JWS key registered for this holding.' } }, { headers: scoped.headers })
        }
        const res = verifyHoldingDetachedJws(check.input.detachedJws, String(body.payload), trustedPubKey)
        return Response.json({ ok: true, data: res }, { headers: scoped.headers })
      }

      if (op === 'sign') {
        const parsed = parseAssessmentInput(jwsSignFields, body)
        if (!parsed.ok)
          return assessmentRefusal(parsed)
        const signed = signHoldingDetachedJws(scoped.farmId, String(body.payload), {
          typ: parsed.input.typ,
          actor,
          target: parsed.input.target ?? 'artifact',
        })
        return Response.json({ ok: true, data: signed }, { status: 201, headers: scoped.headers })
      }

      if (op !== 'manifest') {
        return Response.json({ ok: false, error: 'Unsupported operation; expected manifest, sign, or verify.' }, { status: 422, headers: scoped.headers })
      }

      const parsed = parseAssessmentInput(manifestFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      const manifest = buildSignedChunkedArtifactManifest({ ...parsed.input, data: String(body.data), farmId: scoped.farmId, actor })
      return Response.json({ ok: true, data: manifest }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return Response.json({ ok: false, error: err instanceof Error ? err.message : 'Invalid detached JWS manifest input.' }, { status: 422, headers: scoped.headers })
    }
  },
})

export const FpeAttestationAction = new Action({
  name: 'FpeAttestationAction',
  description: 'Pseudonymize farm/ear-tag identifiers (format-preserving) or evaluate hardware/firmware edge attestation policies',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-fpe-attestation', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'pseudonymize').trim()
    const actor = formatActorLabel(scoped.actor)

    if (op === 'set_policy') {
      if (scoped.accessVia !== 'owner' || scoped.actor.apiKeyId) {
        return Response.json(
          { ok: false, code: 'owner_required', error: 'Only the holding owner (human session) can update device attestation policy.' },
          { status: 403, headers: scoped.headers },
        )
      }
      const parsed = parseAssessmentInput(attestationPolicyFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      try {
        const saved = setHoldingAttestationPolicy(scoped.farmId, parsed.input, actor)
        return Response.json({ ok: true, data: saved }, { status: 201, headers: scoped.headers })
      }
      catch (err) {
        return Response.json(
          { ok: false, error: err instanceof Error ? err.message : 'Invalid attestation policy.' },
          { status: 422, headers: scoped.headers },
        )
      }
    }

    if (op === 'attest') {
      const parsed = parseAssessmentInput(attestationClaimFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      const { deviceId } = parsed.input
      const serverPolicy = getHoldingAttestationPolicy(scoped.farmId)
      if (!serverPolicy) {
        return Response.json({
          ok: true,
          data: {
            trusted: false,
            deviceId,
            failures: ['No server-side holding attestation policy configured; call operation="set_policy" first.'],
          },
        }, { headers: scoped.headers })
      }
      const enrolled = getEnrolledDevice(scoped.farmId, deviceId)
      if (!enrolled || enrolled.status !== 'active' || Boolean(enrolled.revokedAt)) {
        return Response.json({
          ok: true,
          data: {
            trusted: false,
            deviceId,
            failures: ['Edge device is not actively enrolled on this holding (unenrolled or revoked).'],
          },
        }, { status: 403, headers: scoped.headers })
      }
      const result = evaluateEdgeDeviceAttestation(
        {
          ...parsed.input,
          farmId: scoped.farmId,
          enrolledPublicKeyPem: enrolled.publicKeyPem,
          requireSignature: true,
          actor,
        },
        serverPolicy,
      )
      return Response.json({ ok: true, data: result }, { headers: scoped.headers })
    }

    if (op !== 'pseudonymize') {
      return Response.json({ ok: false, error: 'Unsupported operation; expected pseudonymize, attest, or set_policy.' }, { status: 422, headers: scoped.headers })
    }

    const parsed = parseAssessmentInput(pseudonymFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const token = pseudonymizeFarmIdentifier(scoped.farmId, parsed.input.identifier, { preservePrefixLength: parsed.input.preservePrefixLength })
    return Response.json({ ok: true, data: { token } }, { headers: scoped.headers })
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

export default TransitionCowDcadAction
