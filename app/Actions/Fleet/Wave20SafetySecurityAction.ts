import type { HoldingEnvelopeCiphertext, HoldingSignedReceipt } from '../../Support/security/envelope-receipts'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateRoadTransportStvzo } from '../../Support/fleet/road-transport-stvzo'
import { evaluateLiverFlukeForecast, LIVER_FLUKE_SPECIES } from '../../Support/herding/liver-fluke-forecast'
import { evaluateSilageFermentation } from '../../Support/herding/silage-fermentation-quality'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateDockCertificateChain, evaluateEdgeClockSkew } from '../../Support/security/clock-cert-guard'
import {
  issueHoldingSignedReceipt,
  MAX_PLAINTEXT_BYTES,
  MAX_RECEIPT_PAYLOAD_BYTES,
  openHoldingEvidenceEnvelope,
  sealHoldingEvidenceEnvelope,
  verifyHoldingSignedReceipt,
} from '../../Support/security/envelope-receipts'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'
import { pemFromEnv } from '../../Support/security/pem-env'

const sealFields = {
  plaintext: need.string({ maxLength: MAX_PLAINTEXT_BYTES }),
  kekId: maybe.string({ maxLength: 64 }),
  resourceLabel: maybe.string({ maxLength: 120 }),
}

const receiptFields = {
  action: need.string({ maxLength: 80 }),
  target: need.string({ maxLength: 120 }),
  payload: maybe.string({ maxLength: MAX_RECEIPT_PAYLOAD_BYTES }),
}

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

function problemResponse(status: number, title: string, detail: string, headers: Record<string, string>): Response {
  return new Response(JSON.stringify({
    type: `https://openfarm.ing/problems/${status === 403 ? 'forbidden' : 'validation_failed'}`,
    title,
    status,
    detail,
  }), {
    status,
    headers: { ...headers, 'Content-Type': 'application/problem+json; charset=utf-8' },
  })
}

export const SilageFermentationAction = defineAssessment({
  name: 'SilageFermentationAction',
  description: 'Audit silage/haylage fermentation pH, butyric acid, NH3-N, Listeria risk, and aerobic clamp stability',
  path: '/api/herding/silage-fermentation',
  limit: 'herding-silage-fermentation',
  fields: {
    clampOrLotId: maybe.string({ maxLength: 80 }),
    forageType: need.oneOf(['grass_silage', 'maize_silage', 'baled_haylage']),
    dryMatterPct: need.number({ min: 1, max: 100 }),
    ph: need.number({ min: 1, max: 14 }),
    nh3NPercentOfTotalN: need.number({ min: 0, max: 100 }),
    butyricAcidGPerKgDm: need.number({ min: 0, max: 1000 }),
    lacticToAceticRatio: need.number({ min: 0, max: 1000 }),
    yeastLog10CfuPerG: need.number({ min: 0, max: 15 }),
    clampFaceTempDeltaC: need.number({ min: -50, max: 100 }),
  },
  evaluate: input => evaluateSilageFermentation({ ...input, clampOrLotId: input.clampOrLotId ?? '' }),
})

export const LiverFlukeForecastAction = defineAssessment({
  name: 'LiverFlukeForecastAction',
  description: 'Compute Ollerenshaw monthly wetness index (Mt) for pasture liver-fluke (Fasciola hepatica) grazing risk',
  path: '/api/herding/liver-fluke',
  limit: 'herding-liver-fluke',
  fields: {
    pastureName: maybe.string(),
    monthlyRainfallMm: need.number({ min: 0, max: 5000 }),
    monthlyEvapotranspirationMm: need.number({ min: 0, max: 1000 }),
    rainDaysPerMonth: need.integer({ min: 0, max: 31 }),
    meanTempC: need.number({ min: -60, max: 60 }),
    standingWaterOrDitchMarginPresent: need.boolean(),
    species: need.oneOf(LIVER_FLUKE_SPECIES),
  },
  evaluate: input => evaluateLiverFlukeForecast({ ...input, pastureName: input.pastureName ?? '' }),
})

export const RoadTransportStvzoAction = defineAssessment({
  name: 'RoadTransportStvzoAction',
  description: 'Check tractor-trailer gross weight, axle load, width/height, and §70 StVZO escort requirements',
  path: '/api/fleet/road-transport',
  limit: 'fleet-road-transport',
  fields: {
    combinationLabel: maybe.string(),
    grossWeightTonnes: need.number({ min: 0.1, max: 1000 }),
    heaviestSingleAxleTonnes: need.number({ min: 0.1, max: 200 }),
    widthMeters: need.number({ min: 0.1, max: 30 }),
    heightMeters: need.number({ min: 0.1, max: 30 }),
    lengthMeters: need.number({ min: 0.1, max: 200 }),
    maxDesignSpeedKmh: need.number({ min: 1, max: 200 }),
    // Each counts as a no until confirmed, which is the stricter reading.
    axleIsDriven: maybe.boolean(),
    hasSection70ExemptionPermit: maybe.boolean(),
    warningBoardsAndBeaconActive: maybe.boolean(),
    escortVehicleAssigned: maybe.boolean(),
    // Over 4 m high both decide: a load of farm produce may be, away from motorways.
    loadIsFarmProduce: maybe.boolean(),
    usesMotorway: maybe.boolean(),
  },
  evaluate: input => evaluateRoadTransportStvzo({ ...input, combinationLabel: input.combinationLabel ?? '' }),
})

export const EnvelopeKmsAction = new Action({
  name: 'EnvelopeKmsAction',
  description: 'Seal or open AES-256-GCM holding evidence payloads using KEK/DEK envelope encryption',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-envelope-kms', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = jsonBodyOf(request)
    const op = String(body.operation ?? 'seal').trim()
    const actor = formatActorLabel(scoped.actor)

    if (op === 'open') {
      if (!body.envelope || typeof body.envelope !== 'object') {
        return problemResponse(422, 'Missing envelope', 'Operation "open" requires an "envelope" ciphertext object.', scoped.headers)
      }
      const env = body.envelope as HoldingEnvelopeCiphertext
      if (env.farmId !== scoped.farmId) {
        return problemResponse(403, 'Holding mismatch', 'Envelope farmId does not match active holding.', scoped.headers)
      }
      try {
        const plaintext = openHoldingEvidenceEnvelope(env, { expectedFarmId: scoped.farmId, actor })
        return Response.json({ ok: true, data: { plaintext } }, { headers: scoped.headers })
      }
      catch (err) {
        return problemResponse(422, 'Decryption failed', err instanceof Error ? err.message : 'Unable to decrypt envelope.', scoped.headers)
      }
    }

    if (op !== 'seal') {
      return problemResponse(422, 'Invalid operation', 'Operation must be "seal" or "open".', scoped.headers)
    }

    const parsed = parseAssessmentInput(sealFields, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    try {
      // Sealed exactly as sent, spaces and line ends included.
      const envelope = sealHoldingEvidenceEnvelope({ ...parsed.input, plaintext: String(body.plaintext), farmId: scoped.farmId, actor })
      return Response.json({ ok: true, data: envelope }, { status: 201, headers: scoped.headers })
    }
    catch (err) {
      return problemResponse(422, 'Encryption failed', err instanceof Error ? err.message : 'Unable to seal envelope.', scoped.headers)
    }
  },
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

export default SilageFermentationAction
