import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { evaluateLoRaWanBudget } from '../../Support/fleet/lorawan-budget'
import { evaluateEasaRemoteId } from '../../Support/fleet/remote-id'
import { evaluateRtkGnss } from '../../Support/fleet/rtk-gnss'
import { evaluateSmallRuminant } from '../../Support/herding/small-ruminant'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildIslandBloomRevocationSnapshot, verifyHoldingDpopProof } from '../../Support/security/dpop-bloom'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { snapshotCriticalConfigFim } from '../../Support/security/log-fim-guard'
import { requireScopedHolding } from '../../Support/session'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SmallRuminantAction = new Action({
  name: 'SmallRuminantAction',
  description: 'Evaluate sheep and goat lambing hypothermia, FAMACHA targeted worming, footrot, and shearing welfare',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-small-ruminant', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSmallRuminant({
      species: (body.species ?? 'sheep') as 'sheep' | 'goat',
      eweOrDoeCount: Number(body.eweOrDoeCount ?? 80),
      lambingPenAreaM2: Number(body.lambingPenAreaM2 ?? 150),
      newbornAirTempC: Number(body.newbornAirTempC ?? 7),
      newbornWindMs: Number(body.newbornWindMs ?? 2.5),
      highestFamachaScore: Number(body.highestFamachaScore ?? 2) as 1 | 2 | 3 | 4 | 5,
      wetPastureDays14d: Number(body.wetPastureDays14d ?? 4),
      fleeceLengthCm: body.fleeceLengthCm !== undefined ? Number(body.fleeceLengthCm) : 5,
      forecastMaxTempC: Number(body.forecastMaxTempC ?? 19),
    })
    return Response.json({ ok: true, data })
  },
})

export const EasaRemoteIdAction = new Action({
  name: 'EasaRemoteIdAction',
  description: 'Validate and build EASA Direct Remote ID (ASD-STAN prEN 4709-002 / ASTM F3411) broadcast frames',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-remote-id', 60).per('minute')
    const body = getBody(request)
    // A broadcast frame carries the operator, aircraft and position it is given;
    // none of them is filled in with an example.
    const missing = ['operatorRegistrationId', 'uasSerialNumber', 'latitude', 'longitude', 'altitudeAglM', 'groundSpeedMs', 'takeoffLatitude', 'takeoffLongitude']
      .filter(key => body[key] === undefined || body[key] === null || String(body[key]).trim() === '')
    if (missing.length > 0)
      return Response.json({ ok: false, error: `Required: ${missing.join(', ')}.` }, { status: 422 })
    const number = (key: string): number => parseStrictFiniteNumber(body[key]) ?? Number.NaN
    const data = evaluateEasaRemoteId({
      operatorRegistrationId: String(body.operatorRegistrationId),
      uasSerialNumber: String(body.uasSerialNumber),
      latitude: number('latitude'),
      longitude: number('longitude'),
      altitudeAglM: number('altitudeAglM'),
      groundSpeedMs: number('groundSpeedMs'),
      takeoffLatitude: number('takeoffLatitude'),
      takeoffLongitude: number('takeoffLongitude'),
      // No emergency is declared unless one is sent.
      emergencyStatus: (body.emergencyStatus ?? 'none') as 'none' | 'declared' | 'c2_lost' | 'geofence_breach',
      timestampIso: body.timestampIso ? String(body.timestampIso) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const LoRaWanBudgetAction = new Action({
  name: 'LoRaWanBudgetAction',
  description: 'Verify LoRaWAN EU868 ETSI EN 300 220 <= 1% duty cycle, link margin, and sensor battery years',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-lorawan-budget', 60).per('minute')
    const body = getBody(request)
    const data = evaluateLoRaWanBudget({
      spreadingFactor: Number(body.spreadingFactor ?? 9) as 7 | 8 | 9 | 10 | 11 | 12,
      payloadBytes: Number(body.payloadBytes ?? 24),
      uplinksPerHour: Number(body.uplinksPerHour ?? 6),
      distanceKm: Number(body.distanceKm ?? 3.5),
      txPowerDbm: body.txPowerDbm !== undefined ? Number(body.txPowerDbm) : 14,
      batteryCapacityMah: Number(body.batteryCapacityMah ?? 3600),
    })
    return Response.json({ ok: true, data })
  },
})

export const RtkGnssAction = new Action({
  name: 'RtkGnssAction',
  description: 'Evaluate RTK-GNSS/SAPOS NTRIP precision, PDOP, baseline drift, and auto-steer lockout threshold',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-rtk-gnss', 60).per('minute')
    const body = getBody(request)
    const data = evaluateRtkGnss({
      fixMode: (body.fixMode ?? 'rtk_fix') as 'rtk_fix' | 'rtk_float' | 'dgps' | 'standalone',
      satellitesUsed: Number(body.satellitesUsed ?? 15),
      pdop: Number(body.pdop ?? 1.5),
      baselineDistanceKm: Number(body.baselineDistanceKm ?? 4.5),
      correctionAgeSeconds: Number(body.correctionAgeSeconds ?? 1.5),
      operationType: (body.operationType ?? 'precision_hoe_or_seed') as 'precision_hoe_or_seed' | 'spraying_or_fertilizing' | 'tillage',
    })
    return Response.json({ ok: true, data })
  },
})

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
    const body = getBody(request)
    const res = verifyHoldingDpopProof({
      proofJwt: String(body.proofJwt ?? ''),
      expectedHtm: String(body.expectedHtm ?? 'POST'),
      expectedHtu: String(body.expectedHtu ?? 'https://openfarm.ing/api/emergency/halt'),
      accessToken: body.accessToken ? String(body.accessToken) : undefined,
      expectedJkt: body.expectedJkt ? String(body.expectedJkt) : undefined,
      farmId: scoped.farmId,
    })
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
    const body = getBody(request)
    const ids = Array.isArray(body.revokedIds) ? body.revokedIds.slice(0, 500).map(String) : []
    const snap = buildIslandBloomRevocationSnapshot(ids)
    return Response.json({ ok: true, data: snap }, { headers: scoped.headers })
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

export default SmallRuminantAction
