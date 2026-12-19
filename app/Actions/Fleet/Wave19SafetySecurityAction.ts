import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { auditRegulatoryPolicySunsets } from '../../Commands/OpsSunsetAudit'
import { evaluateFuelTankAwsv } from '../../Support/fleet/fuel-tank-awsv'
import { evaluateTransitionCowDcad } from '../../Support/herding/transition-cow-dcad'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import {
  buildSignedChunkedArtifactManifest,
  getHoldingDetachedJwsPublicKey,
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

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const TransitionCowDcadAction = new Action({
  name: 'TransitionCowDcadAction',
  description: 'Evaluate close-up dry-cow DCAD anion balance, milk-fever (Milchfieber) risk, and post-calving BHB ketosis',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-transition-cow', 60).per('minute')
    const body = getBody(request)
    const data = evaluateTransitionCowDcad({
      groupName: String(body.groupName ?? 'Close-Up-Dry-1'),
      rationSodiumPctDm: Number(body.rationSodiumPctDm ?? 0.14),
      rationPotassiumPctDm: Number(body.rationPotassiumPctDm ?? 1.15),
      rationChloridePctDm: Number(body.rationChloridePctDm ?? 0.78),
      rationSulfurPctDm: Number(body.rationSulfurPctDm ?? 0.36),
      meanBloodBhbMmolL: Number(body.meanBloodBhbMmolL ?? 0.8),
      bodyConditionScore1To5: Number(body.bodyConditionScore1To5 ?? 3.3),
    })
    return Response.json({ ok: true, data })
  },
})

export const FuelTankAwsvAction = new Action({
  name: 'FuelTankAwsvAction',
  description: 'Audit farm diesel, heating oil, and AdBlue tank bunding and inspection cadence under German AwSV (WGK 2)',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-fuel-tank-awsv', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFuelTankAwsv({
      tankId: String(body.tankId ?? 'DIESEL-YARD-01'),
      dieselVolumeLiters: Number(body.dieselVolumeLiters ?? 9500),
      doubleWalledWithLeakDetector: body.doubleWalledWithLeakDetector === true,
      retentionBundVolumeLiters: Number(body.retentionBundVolumeLiters ?? 10_000),
      inWaterProtectionZoneWsg: Boolean(body.inWaterProtectionZoneWsg),
      monthsSinceExpertInspection: Number(body.monthsSinceExpertInspection ?? 18),
      adBlueStorageTempC: Number(body.adBlueStorageTempC ?? 6),
    })
    return Response.json({ ok: true, data })
  },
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

    const body = getBody(request)
    const op = String(body.operation ?? 'manifest').trim()
    const actor = formatActorLabel(scoped.actor)

    try {
      if (op === 'verify') {
        // Resolve verification public key strictly from server holding store (never trust caller-supplied PEM)
        const trustedPubKey = getHoldingDetachedJwsPublicKey(scoped.farmId)
        if (!trustedPubKey) {
          return Response.json({ ok: true, data: { valid: false, reason: 'No detached JWS key registered for this holding.' } }, { headers: scoped.headers })
        }
        const res = verifyHoldingDetachedJws(
          String(body.detachedJws ?? ''),
          String(body.payload ?? ''),
          trustedPubKey,
        )
        return Response.json({ ok: true, data: res }, { headers: scoped.headers })
      }

      if (op === 'sign') {
        const signed = signHoldingDetachedJws(scoped.farmId, String(body.payload ?? ''), {
          typ: body.typ ? String(body.typ) : undefined,
          actor,
          target: body.target ? String(body.target) : 'artifact',
        })
        return Response.json({ ok: true, data: signed }, { status: 201, headers: scoped.headers })
      }

      if (op !== 'manifest') {
        return Response.json({ ok: false, error: 'Unsupported operation; expected manifest, sign, or verify.' }, { status: 422, headers: scoped.headers })
      }

      const manifest = buildSignedChunkedArtifactManifest({
        farmId: scoped.farmId,
        filename: String(body.filename ?? 'orthomosaic.tif'),
        data: String(body.data ?? 'OPENFARMING_SAMPLE_DATA'),
        chunkSizeBytes: body.chunkSizeBytes !== undefined ? Number(body.chunkSizeBytes) : 262_144,
        actor,
      })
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

    const body = getBody(request)
    const op = String(body.operation ?? 'pseudonymize').trim()
    const actor = formatActorLabel(scoped.actor)

    if (op === 'set_policy') {
      if (scoped.accessVia !== 'owner' || scoped.actor.apiKeyId) {
        return Response.json(
          { ok: false, code: 'owner_required', error: 'Only the holding owner (human session) can update device attestation policy.' },
          { status: 403, headers: scoped.headers },
        )
      }
      try {
        const saved = setHoldingAttestationPolicy(scoped.farmId, {
          minFirmwareVersion: String(body.minFirmwareVersion ?? '2.4.0'),
          allowedMeasurementsSha256: Array.isArray(body.allowedMeasurementsSha256)
            ? body.allowedMeasurementsSha256.slice(0, 64).map(String)
            : [],
          requireSecureBoot: body.requireSecureBoot !== undefined ? Boolean(body.requireSecureBoot) : true,
          requireDebugPortLocked: body.requireDebugPortLocked !== undefined ? Boolean(body.requireDebugPortLocked) : true,
          maxAttestationAgeMs: body.maxAttestationAgeMs !== undefined ? Number(body.maxAttestationAgeMs) : 300_000,
        }, actor)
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
      const deviceId = String(body.deviceId ?? 'dock-01').trim()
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
          farmId: scoped.farmId,
          deviceId,
          firmwareVersion: String(body.firmwareVersion ?? ''),
          measurementSha256: String(body.measurementSha256 ?? ''),
          secureBootEnabled: Boolean(body.secureBootEnabled),
          debugPortLocked: Boolean(body.debugPortLocked),
          attestedAtMs: body.attestedAtMs !== undefined ? Number(body.attestedAtMs) : Number.NaN,
          signatureBase64: body.signatureBase64 ? String(body.signatureBase64) : undefined,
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

    const token = pseudonymizeFarmIdentifier(scoped.farmId, String(body.identifier ?? 'DE-09-1234-5678'), {
      preservePrefixLength: body.preservePrefixLength !== undefined ? Number(body.preservePrefixLength) : 5,
    })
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
