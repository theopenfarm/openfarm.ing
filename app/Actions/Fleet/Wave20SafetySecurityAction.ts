import type { HoldingEnvelopeCiphertext, HoldingSignedReceipt } from '../../Support/security/envelope-receipts'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateRoadTransportStvzo } from '../../Support/fleet/road-transport-stvzo'
import { evaluateLiverFlukeForecast } from '../../Support/herding/liver-fluke-forecast'
import { evaluateSilageFermentation } from '../../Support/herding/silage-fermentation-quality'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateDockCertificateChain, evaluateEdgeClockSkew } from '../../Support/security/clock-cert-guard'
import {
  issueHoldingSignedReceipt,
  openHoldingEvidenceEnvelope,
  sealHoldingEvidenceEnvelope,
  verifyHoldingSignedReceipt,
} from '../../Support/security/envelope-receipts'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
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

export const SilageFermentationAction = new Action({
  name: 'SilageFermentationAction',
  description: 'Audit silage/haylage fermentation pH, butyric acid, NH3-N, Listeria risk, and aerobic clamp stability',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-silage-fermentation', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSilageFermentation({
      clampOrLotId: String(body.clampOrLotId ?? 'CLAMP-GRASS-1'),
      forageType: (body.forageType ?? 'grass_silage') as 'grass_silage' | 'maize_silage' | 'baled_haylage',
      dryMatterPct: Number(body.dryMatterPct ?? 36),
      ph: Number(body.ph ?? 4.2),
      nh3NPercentOfTotalN: Number(body.nh3NPercentOfTotalN ?? 7.5),
      butyricAcidGPerKgDm: Number(body.butyricAcidGPerKgDm ?? 1.2),
      lacticToAceticRatio: Number(body.lacticToAceticRatio ?? 2.8),
      yeastLog10CfuPerG: Number(body.yeastLog10CfuPerG ?? 3.5),
      clampFaceTempDeltaC: Number(body.clampFaceTempDeltaC ?? 2.0),
    })
    return Response.json({ ok: true, data })
  },
})

export const LiverFlukeForecastAction = new Action({
  name: 'LiverFlukeForecastAction',
  description: 'Compute Ollerenshaw monthly wetness index (Mt) for pasture liver-fluke (Fasciola hepatica) grazing risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-liver-fluke', 60).per('minute')
    const body = getBody(request)
    const data = evaluateLiverFlukeForecast({
      pastureName: String(body.pastureName ?? 'River-Meadow-South'),
      monthlyRainfallMm: Number(body.monthlyRainfallMm ?? 95),
      monthlyEvapotranspirationMm: Number(body.monthlyEvapotranspirationMm ?? 60),
      rainDaysPerMonth: Number(body.rainDaysPerMonth ?? 14),
      meanTempC: Number(body.meanTempC ?? 15.5),
      standingWaterOrDitchMarginPresent: Boolean(body.standingWaterOrDitchMarginPresent),
      species: (body.species ?? 'sheep') as 'sheep' | 'cattle' | 'goats',
    })
    return Response.json({ ok: true, data })
  },
})

export const RoadTransportStvzoAction = new Action({
  name: 'RoadTransportStvzoAction',
  description: 'Check tractor-trailer gross weight, axle load, width/height, and §70 StVZO escort requirements',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-road-transport', 60).per('minute')
    const body = getBody(request)
    const data = evaluateRoadTransportStvzo({
      combinationLabel: String(body.combinationLabel ?? 'Fendt-724 + Tandem-Tipper'),
      grossWeightTonnes: Number(body.grossWeightTonnes ?? 36),
      heaviestSingleAxleTonnes: Number(body.heaviestSingleAxleTonnes ?? 10.0),
      widthMeters: Number(body.widthMeters ?? 2.85),
      heightMeters: Number(body.heightMeters ?? 3.8),
      lengthMeters: Number(body.lengthMeters ?? 15.5),
      maxDesignSpeedKmh: Number(body.maxDesignSpeedKmh ?? 40),
      hasSection70ExemptionPermit: Boolean(body.hasSection70ExemptionPermit),
      warningBoardsAndBeaconActive: body.warningBoardsAndBeaconActive !== undefined ? Boolean(body.warningBoardsAndBeaconActive) : true,
      axleIsDriven: body.axleIsDriven !== undefined ? Boolean(body.axleIsDriven) : false,
      escortVehicleAssigned: body.escortVehicleAssigned === true,
    })
    return Response.json({ ok: true, data })
  },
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

    const body = getBody(request)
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

    try {
      const envelope = sealHoldingEvidenceEnvelope({
        farmId: scoped.farmId,
        plaintext: String(body.plaintext ?? ''),
        kekId: body.kekId ? String(body.kekId) : 'kek-v1',
        resourceLabel: body.resourceLabel ? String(body.resourceLabel) : 'evidence',
        actor,
      })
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

    const body = getBody(request)
    const op = String(body.operation ?? 'issue').trim()
    if (op === 'verify') {
      if (!body.receipt || typeof body.receipt !== 'object') {
        return problemResponse(422, 'Missing receipt', 'Operation "verify" requires a "receipt" object.', scoped.headers)
      }
      const res = verifyHoldingSignedReceipt(
        body.receipt as HoldingSignedReceipt,
        body.expectedPayload !== undefined ? String(body.expectedPayload) : undefined,
        { expectedFarmId: scoped.farmId },
      )
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    if (op !== 'issue') {
      return problemResponse(422, 'Invalid operation', 'Operation must be "issue" or "verify".', scoped.headers)
    }

    const receipt = issueHoldingSignedReceipt({
      farmId: scoped.farmId,
      actor: formatActorLabel(scoped.actor),
      action: String(body.action ?? 'approval.sign'),
      target: String(body.target ?? 'record'),
      payload: String(body.payload ?? '{}'),
    })
    return Response.json({ ok: true, data: receipt }, { status: 201, headers: scoped.headers })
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

    const body = getBody(request)
    const mode = String(body.mode ?? 'clock').trim()
    if (mode === 'cert') {
      // Pin to server-configured trusted CA (fail closed 503 if unconfigured; never trust caller CA PEM).
      const serverCaPem = String(process.env.HOLDING_MTLS_CA_CERT_PEM ?? '').trim().replace(/\\n/g, '\n')
      if (!serverCaPem) {
        if (body.caCertPem) {
          return problemResponse(422, 'Untrusted CA rejected', 'Caller-supplied CA certificates are not accepted; configure HOLDING_MTLS_CA_CERT_PEM server-side.', scoped.headers)
        }
        return problemResponse(503, 'Holding CA not configured', 'HOLDING_MTLS_CA_CERT_PEM must be configured server-side to validate dock mTLS certificates.', scoped.headers)
      }
      const data = evaluateDockCertificateChain({
        leafCertPem: String(body.leafCertPem ?? ''),
        caCertPem: serverCaPem,
        expectedHost: body.expectedHost ? String(body.expectedHost) : undefined,
        minRemainingDays: body.minRemainingDays !== undefined ? Number(body.minRemainingDays) : 30,
      })
      return Response.json({ ok: true, data }, { headers: scoped.headers })
    }

    if (mode !== 'clock') {
      return problemResponse(422, 'Invalid mode', 'Mode must be "clock" or "cert".', scoped.headers)
    }

    const data = evaluateEdgeClockSkew({
      deviceId: String(body.deviceId ?? 'dock-01'),
      deviceTimestampMs: Number(body.deviceTimestampMs ?? Date.now()),
      maxPastSkewMs: body.maxPastSkewMs !== undefined ? Number(body.maxPastSkewMs) : 5_000,
      maxFutureSkewMs: body.maxFutureSkewMs !== undefined ? Number(body.maxFutureSkewMs) : 2_000,
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export default SilageFermentationAction
