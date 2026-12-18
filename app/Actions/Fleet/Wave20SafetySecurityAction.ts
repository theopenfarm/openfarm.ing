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
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = getBody(request)
    const actor = String(scoped.actor.email ?? scoped.actor.userId)
    if (String(body.operation ?? 'seal') === 'open' && body.envelope) {
      const env = body.envelope as HoldingEnvelopeCiphertext
      if (env.farmId !== scoped.farmId) {
        return Response.json({ ok: false, error: 'Envelope farmId does not match active holding.' }, { status: 403, headers: scoped.headers })
      }
      const plaintext = openHoldingEvidenceEnvelope(env)
      return Response.json({ ok: true, data: { plaintext } }, { headers: scoped.headers })
    }

    const envelope = sealHoldingEvidenceEnvelope({
      farmId: scoped.farmId,
      plaintext: String(body.plaintext ?? ''),
      kekId: body.kekId ? String(body.kekId) : 'kek-v1',
      resourceLabel: body.resourceLabel ? String(body.resourceLabel) : 'evidence',
      actor,
    })
    return Response.json({ ok: true, data: envelope }, { status: 201, headers: scoped.headers })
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = getBody(request)
    if (String(body.operation ?? 'issue') === 'verify' && body.receipt) {
      const res = verifyHoldingSignedReceipt(
        body.receipt as HoldingSignedReceipt,
        body.expectedPayload !== undefined ? String(body.expectedPayload) : undefined,
      )
      return Response.json({ ok: true, data: res }, { headers: scoped.headers })
    }

    const receipt = issueHoldingSignedReceipt({
      farmId: scoped.farmId,
      actor: String(scoped.actor.email ?? scoped.actor.userId),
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
    await rateLimit('security-clock-cert', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const body = getBody(request)
    if (String(body.mode ?? 'clock') === 'cert') {
      const data = evaluateDockCertificateChain({
        leafCertPem: String(body.leafCertPem ?? ''),
        caCertPem: body.caCertPem ? String(body.caCertPem) : undefined,
        expectedHost: body.expectedHost ? String(body.expectedHost) : undefined,
        minRemainingDays: body.minRemainingDays !== undefined ? Number(body.minRemainingDays) : 30,
      })
      return Response.json({ ok: true, data }, { headers: scoped.headers })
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
