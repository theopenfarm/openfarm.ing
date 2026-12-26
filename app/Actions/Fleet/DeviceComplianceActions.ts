import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishRequest } from '../../Support/assessment'
import { evaluateLoRaWanBudget } from '../../Support/fleet/lorawan-budget'
import { evaluateDroneNoiseBudget, NOISE_ZONES } from '../../Support/fleet/noise-budget'
import { evaluateEasaRemoteId } from '../../Support/fleet/remote-id'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { verifyEdgeFirmwarePreTakeoff } from '../../Support/security/firmware-guard'
import { pemFromEnv } from '../../Support/security/pem-env'
import { requireScopedHolding } from '../../Support/session'

const firmwareFields = {
  manifest: need.object({
    deviceClass: need.string(),
    version: need.string(),
    artifactSha256: need.string(),
    sbomSha256: need.string(),
    releasedAt: need.string(),
    keyId: need.string(),
    signatureBase64Url: need.string(),
  }),
  expectedDeviceClass: maybe.string(),
  expectedArtifactSha256: maybe.string(),
  minVersion: maybe.string(),
}

publishRequest('/api/security/firmware-attest', firmwareFields)

export const FirmwareAttestAction = new Action({
  name: 'FirmwareAttestAction',
  description: 'Verify Ed25519-signed edge firmware manifest, SHA-256 binary digest, and CVE blocklist before takeoff',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-firmware-attest', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    const pinnedKey = pemFromEnv('OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM')
    if (!pinnedKey) {
      return openFarmProblemResponse({
        status: 503,
        code: 'firmware_trust_anchor_missing',
        title: 'Firmware trust anchor not configured',
        detail: 'OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM must be pinned on the server before verifying edge firmware.',
      })
    }
    const parsed = parseAssessmentInput(firmwareFields, jsonBodyOf(request))
    if (!parsed.ok) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_firmware_manifest',
        title: 'Missing or unreadable firmware manifest',
        detail: parsed.error,
      })
    }
    const { manifest, ...expected } = parsed.input
    const result = verifyEdgeFirmwarePreTakeoff(manifest, pinnedKey, expected)
    if (!result.takeoffPermitted) {
      return openFarmProblemResponse({
        status: 422,
        code: 'firmware_attestation_failed',
        title: 'Edge firmware failed pre-takeoff attestation',
        detail: result.reasons.join(' '),
      })
    }
    return Response.json({ ok: true, data: result }, { headers: scoped.headers })
  },
})

export const NoiseBudgetAction = defineAssessment({
  name: 'NoiseBudgetAction',
  description: 'Evaluate drone fleet TA Lärm dB(A) dwelling attenuation and nighttime quiet-hours limits',
  path: '/api/fleet/noise-budget',
  limit: 'fleet-noise-budget',
  fields: {
    aircraftSourceLwaDb: need.number({ min: 0, max: 200 }),
    distanceToNearestDwellingM: need.number({ min: 0.1, max: 1_000_000 }),
    localHour24: need.number({ min: 0, max: 23.99 }),
    villageZone: need.oneOf(NOISE_ZONES),
    flightMinutesPerDay: maybe.number({ min: 0, max: 1440 }),
    // Left out, the resting hours of Sundays and holidays count too.
    sundayOrHoliday: maybe.boolean(),
  },
  evaluate: evaluateDroneNoiseBudget,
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
