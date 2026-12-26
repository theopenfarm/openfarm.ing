import { Action } from '@stacksjs/actions'
import { problemResponse } from '../../Support/problem-response'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { assessmentRefusal, jsonBodyOf, maybe, need, parseAssessmentInput, publishOperations, publishRequest } from '../../Support/assessment'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { verifyDockMtlsPin } from '../../Support/security/canary-mtls'
import { evaluateDockCertificateChain, evaluateEdgeClockSkew } from '../../Support/security/clock-cert-guard'
import { buildIslandBloomRevocationSnapshot, verifyHoldingDpopProof } from '../../Support/security/dpop-bloom'
import { EDGE_DEVICE_CLASSES, enrollEdgeDevice, issueEdgeBootstrapToken, listEdgeDevices, revokeEdgeDevice, rotateEdgeDeviceKey } from '../../Support/security/edge-enrollment'
import { signEdgeEntitlement, verifyEdgeEntitlement } from '../../Support/security/edge-entitlements'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { pemFromEnv } from '../../Support/security/pem-env'
import { requireScopedHolding } from '../../Support/session'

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

const bootstrapFields = {
  deviceClass: need.oneOf(EDGE_DEVICE_CLASSES),
  label: maybe.string({ maxLength: 120 }),
  ttlSeconds: maybe.integer({ min: 60, max: 3600, description: '900 when left out' }),
}

publishRequest('/api/security/devices/bootstrap', bootstrapFields)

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
    const token = issueEdgeBootstrapToken({ ...parsed.input, farmId, label: parsed.input.label ?? '', issuedByUserId: actor.userId || null })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'edge.bootstrap_issued',
      target: token.label,
      metadata: { deviceClass: token.deviceClass, expiresAt: token.expiresAt },
    })
    return Response.json({ ok: true, data: token }, { status: 201, headers: scoped.headers })
  },
})

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

const enrollFields = {
  bootstrapToken: need.string(),
  deviceId: need.string({ maxLength: 80 }),
  publicKeyPem: need.string({ maxLength: 4096 }),
  challengeSignatureBase64Url: need.string({ maxLength: 512 }),
}

publishRequest('/api/security/devices/enroll', enrollFields)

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

const rotateFields = {
  deviceId: need.string({ maxLength: 80 }),
  revoke: maybe.boolean(),
  newPublicKeyPem: maybe.string({ maxLength: 4096 }),
  graceSeconds: maybe.integer({ min: 0, max: 86_400, description: '3600 when left out' }),
}

publishRequest('/api/security/devices/rotate', rotateFields, {
  anyOf: [{ required: ['newPublicKeyPem'] }, { required: ['revoke'], properties: { revoke: { const: true } } }],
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

    const { actor, farmId } = scoped
    // The security page posts a form, and only to revoke: a key is rotated by the device's own tooling.
    const fromForm = wantsHtml(request)
    const parsed = parseAssessmentInput(rotateFields, fromForm ? { deviceId: request.get('deviceId'), revoke: true } : jsonBodyOf(request))
    if (!parsed.ok)
      return fromForm ? seeOther(withFarmQuery('/dashboard/security?e=device', farmId), request) : assessmentRefusal(parsed)
    const { deviceId, revoke, newPublicKeyPem, graceSeconds } = parsed.input

    if (revoke) {
      const revoked = revokeEdgeDevice(farmId, deviceId)
      if (!revoked)
        return fromForm ? seeOther(withFarmQuery('/dashboard/security?e=device', farmId), request) : Response.json({ ok: false, message: 'Device not found.' }, { status: 404, headers: scoped.headers })
      recordHoldingAudit(farmId, {
        actor: actor.email ?? 'api',
        action: 'edge.device_revoked',
        target: deviceId,
        outcome: 'warn',
      })
      return fromForm
        ? seeOther(withFarmQuery('/dashboard/security?ok=device_revoked', farmId), request)
        : Response.json({ ok: true, data: { deviceId, status: 'revoked' } }, { headers: scoped.headers })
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

const mtlsFields = { presentedSha256: need.string(), certNotAfterIso: maybe.timestamp() }
publishRequest('/api/security/mtls-verify', mtlsFields)

export const MtlsVerifyAction = new Action({
  name: 'MtlsVerifyAction',
  description: 'Verify a dock or rover client X.509 mTLS certificate SHA-256 pin and renewal window',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-mtls-verify', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    const parsed = parseAssessmentInput(mtlsFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    // Load mTLS certificate pins strictly from the holding's server-side enrolled edge device registry.
    const pinnedSha256List = listEdgeDevices(scoped.farmId)
      .filter(d => d.status === 'active')
      .map(d => d.fingerprintSha256)
    const result = verifyDockMtlsPin({
      ...parsed.input,
      pinnedSha256List,
    })
    if (!result.valid) {
      return openFarmProblemResponse({
        status: 403,
        code: result.reason ?? 'mtls_pin_failed',
        title: 'mTLS certificate pin verification failed',
        detail: `Client certificate rejected (${result.reason ?? 'unknown'}).`,
      })
    }
    return Response.json({ ok: true, data: result }, { headers: scoped.headers })
  },
})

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

publishOperations('/api/security/edge-entitlements', 'operation', { sign: entitlementFields, verify: entitlementCheckFields })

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

const dpopFields = {
  proofJwt: need.string({ maxLength: 8192 }),
  expectedHtm: need.string({ maxLength: 16 }),
  expectedHtu: need.string({ maxLength: 2000 }),
  accessToken: maybe.string({ maxLength: 8192 }),
  expectedJkt: maybe.string(),
}

publishRequest('/api/security/dpop-verify', dpopFields)

export const DpopVerifyAction = new Action({
  name: 'DpopVerifyAction',
  description: 'Verify an RFC 9449 Ed25519 DPoP proof-of-possession JWT with SQLite jti anti-replay',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-dpop-verify', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response
    const parsed = parseAssessmentInput(dpopFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const res = verifyHoldingDpopProof({ ...parsed.input, farmId: scoped.farmId })
    if (!res.valid) {
      return openFarmProblemResponse({
        status: 401,
        code: res.reason ?? 'dpop_invalid',
        title: 'RFC 9449 DPoP proof rejected',
        detail: `Sender-constrained proof failed verification (${res.reason ?? 'unknown'}).`,
      })
    }
    return Response.json({ ok: true, data: res }, { headers: scoped.headers })
  },
})

/** The whole list or none: a filter without one of its keys lets that key back in. */
const bloomFields = {
  revokedIds: need.array(need.string(), { maxItems: 500 }),
}

publishRequest('/api/security/bloom-revocation', bloomFields)

export const BloomRevocationAction = new Action({
  name: 'BloomRevocationAction',
  description: 'Build a compact base64 Island-Mode Bloom revocation filter for offline edge docks',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-bloom-revocation', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response
    const parsed = parseAssessmentInput(bloomFields, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const snap = buildIslandBloomRevocationSnapshot(parsed.input.revokedIds)
    return Response.json({ ok: true, data: snap }, { headers: scoped.headers })
  },
})

const certificateFields = {
  leafCertPem: need.string({ maxLength: 16_384 }),
  expectedHost: maybe.string({ maxLength: 253 }),
  minRemainingDays: maybe.number({ min: 0, max: 3650, description: '30 when left out' }),
}

const clockFields = {
  deviceId: need.string(),
  deviceTimestampMs: need.number(),
  maxPastSkewMs: maybe.number({ min: 0, max: 86_400_000, description: '5000 when left out' }),
  maxFutureSkewMs: maybe.number({ min: 0, max: 86_400_000, description: '2000 when left out' }),
}

publishOperations('/api/security/clock-cert-guard', 'mode', { clock: clockFields, cert: certificateFields })

export const ClockCertGuardAction = new Action({
  name: 'ClockCertGuardAction',
  description: 'Validate edge device RTC clock skew or X.509 mTLS certificate chain and renewal headroom',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-clock-cert', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const mode = String(body.mode ?? 'clock').trim()
    if (mode === 'cert') {
      // Pin to server-configured trusted CA (fail closed 503 if unconfigured; never trust caller CA PEM).
      const serverCaPem = pemFromEnv('HOLDING_MTLS_CA_CERT_PEM')
      if (!serverCaPem) {
        if (body.caCertPem) {
          return problemResponse(422, 'Untrusted CA rejected', 'Caller-supplied CA certificates are not accepted; configure HOLDING_MTLS_CA_CERT_PEM server-side.', scoped.headers)
        }
        return problemResponse(503, 'Holding CA not configured', 'HOLDING_MTLS_CA_CERT_PEM must be configured server-side to validate dock mTLS certificates.', scoped.headers)
      }
      const parsed = parseAssessmentInput(certificateFields, body)
      if (!parsed.ok)
        return assessmentRefusal(parsed)
      const data = evaluateDockCertificateChain({ ...parsed.input, caCertPem: serverCaPem })
      return Response.json({ ok: true, data }, { headers: scoped.headers })
    }

    if (mode !== 'clock') {
      return problemResponse(422, 'Invalid mode', 'Mode must be "clock" or "cert".', scoped.headers)
    }

    const parsed = parseAssessmentInput(clockFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const data = evaluateEdgeClockSkew(parsed.input)
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})
