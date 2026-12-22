import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { readTextBody } from '@stacksjs/router/body'
import { gates } from '../../Gates'
import { AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import {
  EDGE_DEVICE_CLASSES,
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
import {
  evaluateStorageHazard,
  REQUIRED_STORAGE_READINGS,
  STORAGE_FACILITY_KINDS,
  STORAGE_READING_RANGES,
} from '../../Support/security/storage-hazard'
import { requireScopedHolding } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

const bootstrapFields = {
  deviceClass: need.oneOf(EDGE_DEVICE_CLASSES),
  label: maybe.string({ maxLength: 120 }),
  ttlSeconds: maybe.integer({ min: 60, max: 3600, description: '900 when left out' }),
}

const enrollFields = {
  bootstrapToken: need.string(),
  deviceId: need.string({ maxLength: 80 }),
  publicKeyPem: need.string({ maxLength: 4096 }),
  challengeSignatureBase64Url: need.string({ maxLength: 512 }),
}

const rotateFields = {
  deviceId: need.string({ maxLength: 80 }),
  revoke: maybe.boolean(),
  newPublicKeyPem: maybe.string({ maxLength: 4096 }),
  graceSeconds: maybe.integer({ min: 0, max: 86_400, description: '3600 when left out' }),
}

/** A number a sensor could really have reported; which ones are required depends on the facility. */
const reading = (key: keyof typeof STORAGE_READING_RANGES) => maybe.number(STORAGE_READING_RANGES[key])

export const StorageHazardEvaluateAction = defineAssessment({
  name: 'StorageHazardEvaluateAction',
  description: 'Evaluate grain-silo mycotoxin/fire, cold-store drift, and slurry-pit H2S/CH4/O2 life-safety telemetry',
  path: '/api/security/storage-hazard',
  limit: 'security-storage-hazard',
  fields: {
    facilityKind: need.oneOf(STORAGE_FACILITY_KINDS),
    facilityName: maybe.string({ maxLength: 120 }),
    h2sPpm: reading('h2sPpm'),
    ch4LelPct: reading('ch4LelPct'),
    nh3Ppm: reading('nh3Ppm'),
    o2Pct: reading('o2Pct'),
    agitatorRunning: maybe.boolean(),
    grainMoisturePct: reading('grainMoisturePct'),
    grainTempC: reading('grainTempC'),
    tempRiseCPerWeek: reading('tempRiseCPerWeek'),
    coPpm: reading('coPpm'),
    storeTempC: reading('storeTempC'),
    targetMinC: reading('targetMinC'),
    targetMaxC: reading('targetMaxC'),
    doorOpenMinutes: reading('doorOpenMinutes'),
  },
  refusalNote: 'Nothing was assessed. Do not enter a slurry pit or silo: not measured.',
  evaluate: (input) => {
    const missing = REQUIRED_STORAGE_READINGS[input.facilityKind].filter(key => input[key] === undefined)
    if (missing.length > 0)
      throw new AssessmentRefusal(`Required for this kind of facility: ${missing.join(', ')}.`, missing)
    return evaluateStorageHazard({ ...input, facilityName: input.facilityName ?? '' })
  },
})

export const EdgeDevicesListAction = new Action({
  name: 'EdgeDevicesListAction',
  description: 'List enrolled zero-trust edge hardware nodes and their pinned Ed25519 fingerprints',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-edge-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read')
    if (!scoped.ok)
      return scoped.response
    return Response.json({ ok: true, data: { devices: listEdgeDevices(scoped.farmId) } }, { headers: scoped.headers })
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write')
    if (!scoped.ok)
      return scoped.response

    const parsed = parseAssessmentInput(bootstrapFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { actor, farmId } = scoped
    const token = issueEdgeBootstrapToken({ ...parsed.input, farmId, label: parsed.input.label ?? '' })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'edge.bootstrap_issued',
      target: token.label,
      metadata: { deviceClass: token.deviceClass, expiresAt: token.expiresAt },
    })
    return Response.json({ ok: true, data: token }, { status: 201, headers: scoped.headers })
  },
})

export const EdgeEnrollAction = new Action({
  name: 'EdgeEnrollAction',
  description: 'Exchange a single-use bootstrap token and Ed25519 CSR signature to pin edge hardware identity',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-edge-enroll', 30).per('hour')
    const parsed = parseAssessmentInput(enrollFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const res = enrollEdgeDevice(parsed.input)
    if (!res.ok) {
      const status = ['device_id_already_enrolled', 'device_id_revoked_cannot_reenroll', 'device_key_enrolled_elsewhere'].includes(res.reason) ? 409 : 403
      return Response.json({ ok: false, reason: res.reason }, { status, headers: PRIVATE_JSON })
    }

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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write')
    if (!scoped.ok)
      return scoped.response

    const parsed = parseAssessmentInput(rotateFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { actor, farmId } = scoped
    const { deviceId, revoke, newPublicKeyPem, graceSeconds } = parsed.input

    if (revoke) {
      const revoked = revokeEdgeDevice(farmId, deviceId)
      if (!revoked)
        return Response.json({ ok: false, message: 'Device not found.' }, { status: 404, headers: scoped.headers })
      recordHoldingAudit(farmId, {
        actor: actor.email ?? 'api',
        action: 'edge.device_revoked',
        target: deviceId,
        outcome: 'warn',
      })
      return Response.json({ ok: true, data: { deviceId, status: 'revoked' } }, { headers: scoped.headers })
    }

    if (!newPublicKeyPem)
      return assessmentRefusal({ error: 'Required: newPublicKeyPem, or revoke as true.', missingFields: ['newPublicKeyPem'] })
    const rotated = rotateEdgeDeviceKey(farmId, deviceId, newPublicKeyPem, graceSeconds)
    if (!rotated.ok)
      return Response.json({ ok: false, reason: rotated.reason }, { status: 422, headers: scoped.headers })

    recordHoldingAudit(farmId, {
      actor: actor.email ?? 'api',
      action: 'edge.key_rotated',
      target: deviceId,
      metadata: { fingerprintSha256: rotated.device.fingerprintSha256 },
    })
    return Response.json({ ok: true, data: rotated.device }, { headers: scoped.headers })
  },
})

const MAX_CSP_REPORT_BYTES = 64 * 1024

/**
 * The report a browser sent. Browsers post it as `application/csp-report` or
 * `application/reports+json`, which the router leaves unread, so it is read
 * here. A report that is too large or not JSON is `null`, and nothing is stored.
 */
async function cspReportBody(request: RequestInstance): Promise<unknown> {
  const parsed = (request as unknown as { jsonBody?: unknown }).jsonBody
  if (parsed !== undefined)
    return parsed
  try {
    return JSON.parse(await readTextBody(request as unknown as Request, MAX_CSP_REPORT_BYTES))
  }
  catch {
    return null
  }
}

export const CspReportIngestAction = new Action({
  name: 'CspReportIngestAction',
  description: 'Ingest browser CSP Level 2 and Reporting API v1 violation reports safely',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-csp-report', 120).per('minute')
    const ingested = recordCspViolationPayload(await cspReportBody(request))
    return Response.json({ ok: true, accepted: ingested.length }, { status: 202 })
  },
})

export const CspReportSummaryAction = new Action({
  name: 'CspReportSummaryAction',
  description: 'Return deduplicated CSP violation buckets for security auditing',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-csp-summary', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read')
    if (!scoped.ok)
      return scoped.response
    const isAdmin = scoped.actor.userId > 0
      ? await gates['access-admin']({ id: scoped.actor.userId, email: scoped.actor.email ?? '' } as never)
      : false
    if (!isAdmin)
      return Response.json({ ok: false, message: 'Administrator role required.' }, { status: 403, headers: scoped.headers })
    return Response.json({ ok: true, data: { buckets: listCspViolationSummary() } }, { headers: scoped.headers })
  },
})

export default StorageHazardEvaluateAction
