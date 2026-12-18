import type { EdgeDeviceClass } from '../../Support/security/edge-enrollment'
import type { StorageFacilityKind } from '../../Support/security/storage-hazard'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import {
  enrollEdgeDevice,
  issueEdgeBootstrapToken,
  listEdgeDevices,
  revokeEdgeDevice,
  rotateEdgeDeviceKey,
} from '../../Support/security/edge-enrollment'
import {
  listCspViolationSummary,
  recordCspViolationPayload,
  recordHoldingAudit,
} from '../../Support/security/holding-audit'
import { evaluateStorageHazard } from '../../Support/security/storage-hazard'
import { resolveHoldingApiActor } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const StorageHazardEvaluateAction = new Action({
  name: 'StorageHazardEvaluateAction',
  description: 'Evaluate grain-silo mycotoxin/fire, cold-store drift, and slurry-pit H2S/CH4/O2 life-safety telemetry',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-storage-hazard', 60).per('minute')
    const body = getBody(request)
    const data = evaluateStorageHazard({
      facilityKind: (body.facilityKind ?? 'slurry_pit') as StorageFacilityKind,
      facilityName: String(body.facilityName ?? 'North Slurry Pit'),
      h2sPpm: body.h2sPpm !== undefined ? Number(body.h2sPpm) : undefined,
      ch4LelPct: body.ch4LelPct !== undefined ? Number(body.ch4LelPct) : undefined,
      nh3Ppm: body.nh3Ppm !== undefined ? Number(body.nh3Ppm) : undefined,
      o2Pct: body.o2Pct !== undefined ? Number(body.o2Pct) : undefined,
      agitatorRunning: Boolean(body.agitatorRunning),
      grainMoisturePct: body.grainMoisturePct !== undefined ? Number(body.grainMoisturePct) : undefined,
      grainTempC: body.grainTempC !== undefined ? Number(body.grainTempC) : undefined,
      tempRiseCPerWeek: body.tempRiseCPerWeek !== undefined ? Number(body.tempRiseCPerWeek) : undefined,
      coPpm: body.coPpm !== undefined ? Number(body.coPpm) : undefined,
      storeTempC: body.storeTempC !== undefined ? Number(body.storeTempC) : undefined,
      targetMinC: body.targetMinC !== undefined ? Number(body.targetMinC) : undefined,
      targetMaxC: body.targetMaxC !== undefined ? Number(body.targetMaxC) : undefined,
      doorOpenMinutes: body.doorOpenMinutes !== undefined ? Number(body.doorOpenMinutes) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const EdgeDevicesListAction = new Action({
  name: 'EdgeDevicesListAction',
  description: 'List enrolled zero-trust edge hardware nodes and their pinned Ed25519 fingerprints',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-edge-list', 60).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'security:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    return Response.json({ ok: true, data: { devices: listEdgeDevices(farmId) } }, { headers: PRIVATE_JSON })
  },
})

export const EdgeBootstrapAction = new Action({
  name: 'EdgeBootstrapAction',
  description: 'Issue a 15-minute single-use bootstrap token for zero-trust field dock or rover onboarding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-edge-bootstrap', 20).per('hour')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'edge:ingest')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const token = issueEdgeBootstrapToken({
      farmId,
      deviceClass: (body.deviceClass ?? 'dock_v2') as EdgeDeviceClass,
      label: String(body.label ?? 'North Dock Node'),
      ttlSeconds: body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : 900,
    })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'edge.bootstrap_issued',
      target: token.label,
      metadata: { deviceClass: token.deviceClass, expiresAt: token.expiresAt },
    })
    return Response.json({ ok: true, data: token }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const EdgeEnrollAction = new Action({
  name: 'EdgeEnrollAction',
  description: 'Exchange a single-use bootstrap token and Ed25519 CSR signature to pin edge hardware identity',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-edge-enroll', 30).per('hour')
    const body = getBody(request)
    const res = enrollEdgeDevice({
      bootstrapToken: String(body.bootstrapToken ?? ''),
      deviceId: String(body.deviceId ?? ''),
      publicKeyPem: String(body.publicKeyPem ?? ''),
      challengeSignatureBase64Url: String(body.challengeSignatureBase64Url ?? ''),
    })
    if (!res.ok)
      return Response.json({ ok: false, reason: res.reason }, { status: 403, headers: PRIVATE_JSON })

    recordHoldingAudit(res.device.farmId, {
      actor: `device:${res.device.deviceId}`,
      action: 'edge.device_enrolled',
      target: res.device.deviceId,
      metadata: { deviceClass: res.device.deviceClass, fingerprintSha256: res.device.fingerprintSha256 },
    })
    return Response.json({ ok: true, data: res.device }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const EdgeRotateKeyAction = new Action({
  name: 'EdgeRotateKeyAction',
  description: 'Rotate or revoke an enrolled edge device Ed25519 key with optional dual-key grace window',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-edge-rotate', 30).per('hour')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'edge:ingest')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const deviceId = String(body.deviceId ?? '').trim()
    if (!deviceId)
      return Response.json({ ok: false, message: 'Provide deviceId.' }, { status: 422, headers: PRIVATE_JSON })

    if (body.revoke === true) {
      const revoked = revokeEdgeDevice(farmId, deviceId)
      if (!revoked)
        return Response.json({ ok: false, message: 'Device not found.' }, { status: 404, headers: PRIVATE_JSON })
      recordHoldingAudit(farmId, {
        actor: actor.email ?? 'api',
        action: 'edge.device_revoked',
        target: deviceId,
        outcome: 'warn',
      })
      return Response.json({ ok: true, data: { deviceId, status: 'revoked' } }, { headers: PRIVATE_JSON })
    }

    const rotated = rotateEdgeDeviceKey(farmId, deviceId, String(body.newPublicKeyPem ?? ''), Number(body.graceSeconds ?? 3600))
    if (!rotated.ok)
      return Response.json({ ok: false, reason: rotated.reason }, { status: 422, headers: PRIVATE_JSON })

    recordHoldingAudit(farmId, {
      actor: actor.email ?? 'api',
      action: 'edge.key_rotated',
      target: deviceId,
      metadata: { fingerprintSha256: rotated.device.fingerprintSha256 },
    })
    return Response.json({ ok: true, data: rotated.device }, { headers: PRIVATE_JSON })
  },
})

export const CspReportIngestAction = new Action({
  name: 'CspReportIngestAction',
  description: 'Ingest browser CSP Level 2 and Reporting API v1 violation reports safely',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-csp-report', 120).per('minute')
    const body = getBody(request)
    const ingested = recordCspViolationPayload(body)
    return Response.json({ ok: true, accepted: ingested.length }, { status: 202 })
  },
})

export const CspReportSummaryAction = new Action({
  name: 'CspReportSummaryAction',
  description: 'Return deduplicated CSP violation buckets for security auditing',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-csp-summary', 30).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'security:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    return Response.json({ ok: true, data: { buckets: listCspViolationSummary() } }, { headers: PRIVATE_JSON })
  },
})

export default StorageHazardEvaluateAction
