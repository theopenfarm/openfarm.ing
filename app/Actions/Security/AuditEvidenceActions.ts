import type { HoldingSignedReceipt } from '../../Support/security/envelope-receipts'
import { problemResponse } from '../../Support/problem-response'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { Buffer } from 'node:buffer'
import { createPublicKey, verify } from 'node:crypto'
import { holdingReport } from '../../Support/agronomy/holding-report'
import { assessmentRefusal, jsonBodyOf, MAX_REQUEST_TEXT, maybe, need, parseAssessmentInput, publishOperations, publishRequest, requiring } from '../../Support/assessment'
import { holdingForAction } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildSignedComplianceBundle } from '../../Support/security/audit-bundle'
import { lockHoldingCommitment, revealHoldingCommitment } from '../../Support/security/commit-reveal-lock'
import { exportHoldingSiemFeed } from '../../Support/security/consent-siem'
import { buildSignedChunkedArtifactManifest, getHoldingDetachedJwsPublicKey, MAX_CHUNK_SIZE_BYTES, signHoldingDetachedJws, verifyHoldingDetachedJws } from '../../Support/security/detached-jws-manifest'
import { getEnrolledDevice } from '../../Support/security/edge-enrollment'
import { issueHoldingSignedReceipt, MAX_RECEIPT_PAYLOAD_BYTES, verifyHoldingSignedReceipt } from '../../Support/security/envelope-receipts'
import { MAX_EVIDENCE_BYTES, openFarmProblemResponse, sanitizeFieldEvidenceBinary } from '../../Support/security/evidence-sanitizer'
import { evaluateEdgeDeviceAttestation, getHoldingAttestationPolicy, pseudonymizeFarmIdentifier, setHoldingAttestationPolicy } from '../../Support/security/fpe-attestation'
import { securityOverviewFor } from '../../Support/security/incidents'
import { measuredCertificate } from '../../Support/security/measured-readiness'
import { buildHoldingAuditMerkleAnchor } from '../../Support/security/merkle-audit'
import { appendHoldingKeyTransparency, verifyHoldingKeyTransparency } from '../../Support/security/shamir-key-transparency'
import { getLatestHoldingSignedTreeHead, issueHoldingSignedTreeHead } from '../../Support/security/sth-sequence'
import { formatActorLabel, requireScopedHolding, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const SignedAuditBundleAction = new Action({
  name: 'SignedAuditBundleAction',
  description: 'Export an Ed25519-signed multi-artifact regulator and insurer audit bundle',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('signed-audit-bundle', 30).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, { all: ['prescriptions:read', 'sustainability:read', 'security:read'] })
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

    const now = new Date()
    const report = await holdingReport(farm.id, farm.name, now).catch(() => null)
    if (!report?.journal)
      return Response.json({ ok: false, message: 'Application or survey evidence unavailable. Nothing signed.' }, { status: 503, headers: PRIVATE_JSON })
    const { ledger, nutrient, journal, activity } = report
    if (!(ledger.totalHectares > 0))
      return Response.json({ ok: false, message: 'Register parcel hectares before signing.' }, { status: 422, headers: PRIVATE_JSON })
    const cert = measuredCertificate(farm.name, await securityOverviewFor(farm.id), now)

    const bundle = buildSignedComplianceBundle({
      bundleId: `OF-AUDIT-${farm.id}-${new Date().toISOString().slice(0, 10)}`,
      holdingName: farm.name,
      artifacts: [
        { filename: 'activity.json', contentType: 'application/json', content: JSON.stringify(activity) },
        { filename: 'sustainability-gap.csv', contentType: 'text/csv', content: ledger.csvRows },
        { filename: 'pflschg-spritzbuch.csv', contentType: 'text/csv', content: journal.csv },
        { filename: 'nutrient-applications.json', contentType: 'application/json', content: JSON.stringify(nutrient, null, 2) },
        { filename: 'insurer-certificate.json', contentType: 'application/json', content: JSON.stringify(cert, null, 2) },
      ],
    })

    return Response.json({ ok: true, data: bundle }, {
      headers: {
        ...PRIVATE_JSON,
        'X-Bundle-Root-Sha256': bundle.rootSha256,
      },
    })
  },
})

export const EvidenceSanitizeAction = new Action({
  name: 'EvidenceSanitizeAction',
  description: 'Verify binary magic bytes, reject polyglot scripts, and strip JPEG EXIF GPS metadata',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-evidence-sanitize', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const base64 = typeof body.base64 === 'string' ? body.base64.replace(/\s/g, '') : ''
    if (!base64) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_payload',
        title: 'Missing base64 binary payload',
        detail: 'Provide base64 field evidence bytes.',
      })
    }
    if (base64.length > MAX_REQUEST_TEXT) {
      return openFarmProblemResponse({
        status: 413,
        code: 'payload_too_large',
        title: 'Uploaded binary exceeds maximum size',
        detail: `Field evidence must not exceed ${MAX_EVIDENCE_BYTES / 1000} kB.`,
      })
    }
    // Decoding skips characters it does not know, which would check and hash a different file.
    if (base64.length % 4 !== 0 || !/^[A-Z0-9+/]+={0,2}$/i.test(base64)) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_base64',
        title: 'Unreadable base64 payload',
        detail: 'base64 must be the plain base64 text of the file, without a data: prefix.',
      })
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'))
    const result = sanitizeFieldEvidenceBinary(bytes, {
      stripExif: String(body.stripExif) !== 'false',
      includeBase64: String(body.includeBase64) === 'true',
    })
    if (!result.allowed) {
      return openFarmProblemResponse({
        status: 422,
        code: result.reason ?? 'invalid_binary',
        title: 'Uploaded binary rejected',
        detail: `Evidence binary failed inspection (${result.reason ?? 'unknown'}).`,
      })
    }
    return Response.json({ ok: true, data: result }, { headers: scoped.headers })
  },
})

export const SiemExportAction = new Action({
  name: 'SiemExportAction',
  description: 'Export holding security audit feed in OCSF v1.1 NDJSON or ArcSight CEF format',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-siem-export', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const format = String(request.get('format') ?? 'ocsf').toLowerCase() === 'cef' ? 'cef' : 'ocsf'
    const limit = Number(request.get('limit') ?? 100)
    const exported = exportHoldingSiemFeed(scoped.farmId, format, Number.isFinite(limit) ? limit : 100)
    return new Response(exported.payload, {
      status: 200,
      headers: {
        ...scoped.headers,
        'Content-Type': exported.contentType,
        'X-OpenFarming-SIEM-Format': exported.format,
        'X-OpenFarming-SIEM-Count': String(exported.count),
        'X-OpenFarming-SIEM-SHA256': exported.sha256,
      },
    })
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

const commitmentFields = {
  label: need.string({ maxLength: 120 }),
  category: need.oneOf(['mission_plan', 'yield_estimate', 'sealed_tender', 'inspection']),
  payload: need.json('The document to commit to, as text or an object'),
}

const revealFields = {
  commitmentId: need.string(),
  saltHex: need.string(),
  payload: need.json('The document as committed'),
}

function isCommittable(payload: unknown): payload is string | Record<string, unknown> {
  return typeof payload === 'string' || (typeof payload === 'object' && payload !== null)
}

publishOperations('/api/security/commit-reveal', 'operation', { lock: commitmentFields, reveal: revealFields })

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

    const body = jsonBodyOf(request)
    const asked = parseAssessmentInput({ operation: maybe.oneOf(['lock', 'reveal']) }, body)
    if (!asked.ok)
      return assessmentRefusal(asked)
    const actor = formatActorLabel(scoped.actor)
    if (asked.input.operation === 'reveal') {
      // Refused before it is compared, so an incomplete reveal does not count as a failed attempt.
      const reveal = parseAssessmentInput(revealFields, body)
      if (!reveal.ok)
        return assessmentRefusal(reveal)
      if (!isCommittable(reveal.input.payload))
        return assessmentRefusal({ error: 'payload must be text or an object.', invalidFields: { payload: 'text or an object' } })
      const res = revealHoldingCommitment({ ...reveal.input, payload: reveal.input.payload, farmId: scoped.farmId, actor })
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

    const parsed = parseAssessmentInput(commitmentFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    if (!isCommittable(parsed.input.payload))
      return assessmentRefusal({ error: 'payload must be text or an object.', invalidFields: { payload: 'text or an object' } })
    const locked = lockHoldingCommitment({ ...parsed.input, payload: parsed.input.payload, farmId: scoped.farmId, actor })
    return Response.json({ ok: true, data: locked }, { status: 201, headers: scoped.headers })
  },
})

export const KeyTransparencyListAction = new Action({
  name: 'KeyTransparencyListAction',
  description: 'Verify a holding append-only Key Transparency log against equivocation',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-kt-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response
    const data = verifyHoldingKeyTransparency(scoped.farmId)
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

const keyTransparencyFields = {
  deviceId: need.string(),
  publicKeyMaterial: need.string({ maxLength: 4096 }),
  action: need.oneOf(['register', 'rotate', 'revoke']),
  proofSignatureBase64Url: maybe.string({ maxLength: 1000 }),
}

publishRequest('/api/security/key-transparency', requiring(keyTransparencyFields, 'proofSignatureBase64Url'))

export const KeyTransparencyAppendAction = new Action({
  name: 'KeyTransparencyAppendAction',
  description: 'Append an edge device public-key registration, rotation, or revocation to the Key Transparency log',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-kt-append', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    if (scoped.accessVia !== 'owner' || scoped.actor.apiKeyId) {
      return openFarmProblemResponse({
        status: 403,
        code: 'kt_owner_required',
        title: 'Holding owner session required for Key Transparency writes',
        detail: 'Only the holding owner (human session) may append Key Transparency entries.',
      })
    }

    const parsed = parseAssessmentInput(keyTransparencyFields, jsonBodyOf(request))
    if (!parsed.ok) {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_kt_entry',
        title: 'Invalid Key Transparency entry',
        detail: parsed.error,
      })
    }
    const { deviceId, publicKeyMaterial, action: rawAction, proofSignatureBase64Url: proofSig } = parsed.input

    const enrolled = getEnrolledDevice(scoped.farmId, deviceId)
    if (!enrolled) {
      return openFarmProblemResponse({
        status: 422,
        code: 'kt_device_not_enrolled',
        title: 'Device not enrolled on holding',
        detail: `No edge device "${deviceId}" is enrolled on holding #${scoped.farmId}.`,
      })
    }

    let verifyKeyPem: string
    if (publicKeyMaterial.includes('BEGIN PUBLIC KEY')) {
      try {
        const parsed = createPublicKey(publicKeyMaterial)
        if (parsed.asymmetricKeyType !== 'ed25519') {
          return openFarmProblemResponse({
            status: 422,
            code: 'invalid_kt_key_type',
            title: 'Unsupported public key type',
            detail: 'Key Transparency requires an Ed25519 SPKI public key PEM.',
          })
        }
        verifyKeyPem = rawAction === 'revoke' ? enrolled.publicKeyPem : publicKeyMaterial
      }
      catch {
        return openFarmProblemResponse({
          status: 422,
          code: 'invalid_kt_key',
          title: 'Invalid public key PEM',
          detail: 'Could not parse Ed25519 SPKI public key.',
        })
      }
    }
    else if (/^[a-f0-9]{64}$/i.test(publicKeyMaterial)) {
      verifyKeyPem = enrolled.publicKeyPem
    }
    else {
      return openFarmProblemResponse({
        status: 422,
        code: 'invalid_kt_key',
        title: 'Invalid publicKeyMaterial',
        detail: 'Provide an Ed25519 SPKI PEM or 64-character SHA-256 fingerprint.',
      })
    }

    if (!proofSig) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_kt_pop_signature',
        title: 'Proof-of-possession signature required',
        detail: 'Provide proofSignatureBase64Url signing the canonical Key Transparency append statement.',
      })
    }
    try {
      const challenge = Buffer.from(`openfarm.ing:kt-append:v1:${scoped.farmId}:${deviceId}:${rawAction}:${publicKeyMaterial}`, 'utf8')
      const sigBuf = Buffer.from(proofSig, 'base64url')
      if (sigBuf.length !== 64 || !verify(null, challenge, createPublicKey(verifyKeyPem), sigBuf)) {
        return openFarmProblemResponse({
          status: 403,
          code: 'invalid_kt_pop_signature',
          title: 'Key Transparency proof-of-possession failed',
          detail: 'Ed25519 proof-of-possession signature did not verify.',
        })
      }
    }
    catch {
      return openFarmProblemResponse({
        status: 403,
        code: 'invalid_kt_pop_signature',
        title: 'Key Transparency proof-of-possession failed',
        detail: 'Malformed Ed25519 proof-of-possession signature.',
      })
    }

    const entry = appendHoldingKeyTransparency({
      farmId: scoped.farmId,
      deviceId,
      publicKeyMaterial,
      action: rawAction,
      actor: String(scoped.actor.email ?? `user:${scoped.actor.userId}`),
    })
    return Response.json({ ok: true, data: entry }, { status: 201, headers: scoped.headers })
  },
})

export const SignedTreeHeadAction = new Action({
  name: 'SignedTreeHeadAction',
  description: 'Read the latest Ed25519 Signed Tree Head checkpoint over the holding audit Merkle root (read-only)',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-sth', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const latest = getLatestHoldingSignedTreeHead(scoped.farmId)
    return Response.json({
      ok: true,
      data: {
        sth: latest,
        issued: latest !== null,
      },
    }, { headers: scoped.headers })
  },
})

export const IssueSignedTreeHeadAction = new Action({
  name: 'IssueSignedTreeHeadAction',
  description: 'Issue and verify a new Ed25519 Signed Tree Head checkpoint over the holding audit Merkle root',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-sth-issue', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const data = issueHoldingSignedTreeHead(scoped.farmId)
    return Response.json({ ok: true, data }, { status: 201, headers: scoped.headers })
  },
})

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

publishOperations('/api/security/detached-jws', 'operation', { manifest: manifestFields, sign: jwsSignFields, verify: jwsVerifyFields })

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

publishOperations('/api/security/fpe-attestation', 'operation', { pseudonymize: pseudonymFields, attest: attestationClaimFields, set_policy: attestationPolicyFields })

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

const receiptFields = {
  action: need.string({ maxLength: 80 }),
  target: need.string({ maxLength: 120 }),
  payload: maybe.string({ maxLength: MAX_RECEIPT_PAYLOAD_BYTES }),
}

publishOperations('/api/security/signed-receipt', 'operation', {
  issue: receiptFields,
  verify: { receipt: need.json('The receipt as it was issued'), expectedPayload: maybe.string({ maxLength: MAX_RECEIPT_PAYLOAD_BYTES }) },
})

export const SignedReceiptAction = new Action({
  name: 'SignedReceiptAction',
  description: 'Issue or verify Ed25519 non-repudiation action receipts chained per holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-signed-receipt', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'issue').trim()
    if (op === 'verify') {
      if (!body.receipt || typeof body.receipt !== 'object') {
        return problemResponse(422, 'Missing receipt', 'Operation "verify" requires a "receipt" object.', scoped.headers)
      }
      if (body.expectedPayload !== undefined && typeof body.expectedPayload !== 'string')
        return problemResponse(422, 'Invalid expectedPayload', 'expectedPayload must be the text the receipt was issued for.', scoped.headers)
      const res = verifyHoldingSignedReceipt(
        body.receipt as HoldingSignedReceipt,
        typeof body.expectedPayload === 'string' ? body.expectedPayload : undefined,
        { expectedFarmId: scoped.farmId },
      )
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    if (op !== 'issue') {
      return problemResponse(422, 'Invalid operation', 'Operation must be "issue" or "verify".', scoped.headers)
    }

    const parsed = parseAssessmentInput(receiptFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    try {
      const receipt = issueHoldingSignedReceipt({
        farmId: scoped.farmId,
        actor: formatActorLabel(scoped.actor),
        action: parsed.input.action,
        target: parsed.input.target,
        // Without a payload the receipt covers the action and target alone.
        payload: typeof body.payload === 'string' ? body.payload : '',
      })
      return Response.json({ ok: true, data: receipt }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return problemResponse(422, 'Receipt not issued', err instanceof Error ? err.message : 'Unable to issue the receipt.', scoped.headers)
    }
  },
})
