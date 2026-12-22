import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { gates } from '../../Gates'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateLoRaWanBudget } from '../../Support/fleet/lorawan-budget'
import { evaluateEasaRemoteId } from '../../Support/fleet/remote-id'
import { evaluateRtkGnss } from '../../Support/fleet/rtk-gnss'
import { evaluateSmallRuminant } from '../../Support/herding/small-ruminant'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildIslandBloomRevocationSnapshot, verifyHoldingDpopProof } from '../../Support/security/dpop-bloom'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { snapshotCriticalConfigFim } from '../../Support/security/log-fim-guard'
import { requireScopedHolding } from '../../Support/session'

const dpopFields = {
  proofJwt: need.string({ maxLength: 8192 }),
  expectedHtm: need.string({ maxLength: 16 }),
  expectedHtu: need.string({ maxLength: 2000 }),
  accessToken: maybe.string({ maxLength: 8192 }),
  expectedJkt: maybe.string(),
}

/** The whole list or none: a filter without one of its keys lets that key back in. */
const bloomFields = {
  revokedIds: need.array(need.string(), { maxItems: 500 }),
}

export const SmallRuminantAction = defineAssessment({
  name: 'SmallRuminantAction',
  description: 'Evaluate sheep and goat lambing hypothermia, FAMACHA targeted worming, footrot, and shearing welfare',
  path: '/api/herding/small-ruminant',
  limit: 'herding-small-ruminant',
  fields: {
    species: need.oneOf(['sheep', 'goat']),
    eweOrDoeCount: need.integer({ min: 1, max: 1_000_000 }),
    lambingPenAreaM2: need.number({ min: 0.1, max: 1_000_000 }),
    newbornAirTempC: need.number({ min: -60, max: 60 }),
    newbornWindMs: need.number({ min: 0, max: 100 }),
    highestFamachaScore: need.oneOf([1, 2, 3, 4, 5]),
    wetPastureDays14d: need.integer({ min: 0, max: 14 }),
    fleeceLengthCm: maybe.number({ min: 0, max: 60, description: 'Sheep only. Without it shearing is reported as not assessed' }),
    forecastMaxTempC: need.number({ min: -60, max: 60 }),
  },
  evaluate: evaluateSmallRuminant,
})

export const EasaRemoteIdAction = defineAssessment({
  name: 'EasaRemoteIdAction',
  description: 'Validate and build EASA Direct Remote ID (ASD-STAN prEN 4709-002 / ASTM F3411) broadcast frames',
  path: '/api/fleet/remote-id',
  limit: 'fleet-remote-id',
  // A broadcast frame carries the operator, aircraft, position and emergency
  // status it is given; none of them is filled in with an example.
  fields: {
    operatorRegistrationId: need.string(),
    uasSerialNumber: need.string(),
    latitude: need.number({ min: -90, max: 90 }),
    longitude: need.number({ min: -180, max: 180 }),
    altitudeAglM: need.number({ min: 0, max: 20_000 }),
    groundSpeedMs: need.number({ min: 0, max: 300 }),
    takeoffLatitude: need.number({ min: -90, max: 90 }),
    takeoffLongitude: need.number({ min: -180, max: 180 }),
    emergencyStatus: need.oneOf(['none', 'declared', 'c2_lost', 'geofence_breach']),
    timestampIso: maybe.timestamp(),
  },
  evaluate: evaluateEasaRemoteId,
})

export const LoRaWanBudgetAction = defineAssessment({
  name: 'LoRaWanBudgetAction',
  description: 'Verify LoRaWAN EU868 ETSI EN 300 220 <= 1% duty cycle, link margin, and sensor battery years',
  path: '/api/fleet/lorawan-budget',
  limit: 'fleet-lorawan-budget',
  fields: {
    spreadingFactor: need.oneOf([7, 8, 9, 10, 11, 12]),
    payloadBytes: need.integer({ min: 1, max: 255 }),
    uplinksPerHour: need.number({ min: 0, max: 36_000 }),
    distanceKm: need.number({ min: 0.001, max: 1000 }),
    txPowerDbm: need.number({ min: -30, max: 30 }),
    batteryCapacityMah: need.number({ min: 1, max: 1_000_000 }),
  },
  evaluate: evaluateLoRaWanBudget,
})

export const RtkGnssAction = defineAssessment({
  name: 'RtkGnssAction',
  description: 'Evaluate RTK-GNSS/SAPOS NTRIP precision, PDOP, baseline drift, and auto-steer lockout threshold',
  path: '/api/fleet/rtk-gnss',
  limit: 'fleet-rtk-gnss',
  fields: {
    fixMode: need.oneOf(['rtk_fix', 'rtk_float', 'dgps', 'standalone']),
    satellitesUsed: need.integer({ min: 0, max: 200 }),
    pdop: need.number({ min: 0, max: 100 }),
    baselineDistanceKm: need.number({ min: 0, max: 5000 }),
    correctionAgeSeconds: need.number({ min: 0, max: 1_000_000 }),
    operationType: need.oneOf(['precision_hoe_or_seed', 'spraying_or_fertilizing', 'tillage']),
  },
  evaluate: evaluateRtkGnss,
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
