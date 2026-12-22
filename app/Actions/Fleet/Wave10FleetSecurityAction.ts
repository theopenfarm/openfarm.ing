import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { AssessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateMachineryEfficiency, MACHINE_KINDS } from '../../Support/fleet/machinery-efficiency'
import { MAX_ROUTE_FIELDS, planSwarmFieldRoute } from '../../Support/fleet/swarm-router'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { evaluateFarmGovernance } from '../../Support/security/farm-governance'
import { verifyEdgeFirmwarePreTakeoff } from '../../Support/security/firmware-guard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'
import { pemFromEnv } from '../../Support/security/pem-env'

export const MachineryEfficiencyAction = defineAssessment({
  name: 'MachineryEfficiencyAction',
  description: 'Evaluate ISOBUS tractor wheel-slip, tire pressure, fuel burn, and combine sieve grain loss',
  path: '/api/fleet/machinery-efficiency',
  limit: 'fleet-machinery-efficiency',
  fields: {
    machineName: maybe.string({ maxLength: 120 }),
    machineKind: need.oneOf(MACHINE_KINDS),
    wheelSlipPct: need.number({ min: 0, max: 100 }),
    currentTirePressureBar: need.number({ min: 0.1, max: 12 }),
    fuelLitersPerHa: need.number({ min: 0, max: 1000 }),
    idleTimePct: need.number({ min: 0, max: 100 }),
    combineGrainLossPct: maybe.number({ min: 0, max: 100, description: 'Required for combine_harvester' }),
    expectedYieldTonnesHa: maybe.number({ min: 0.1, max: 200 }),
    grainPriceEurPerTonne: maybe.number({ min: 0, max: 100_000 }),
  },
  evaluate: (input) => {
    if (input.machineKind === 'combine_harvester' && input.combineGrainLossPct === undefined)
      throw new AssessmentRefusal('Required for a combine: combineGrainLossPct.', ['combineGrainLossPct'])
    return evaluateMachineryEfficiency({ ...input, machineName: input.machineName ?? '' })
  },
})

export const SwarmRouteAction = defineAssessment({
  name: 'SwarmRouteAction',
  description: 'Optimize multi-field drone visit order (TSP + 2-opt) and crosswind-aligned flight track heading',
  path: '/api/fleet/swarm-route',
  limit: 'fleet-swarm-route',
  fields: {
    dockLat: need.number({ min: -90, max: 90 }),
    dockLon: need.number({ min: -180, max: 180 }),
    windFromDeg: need.number({ min: 0, max: 360 }),
    hectaresPerBattery: need.number({ min: 0.1, max: 10_000 }),
    fields: need.array(need.object({
      fieldId: need.integer({ min: 0 }),
      fieldName: maybe.string(),
      lat: need.number({ min: -90, max: 90 }),
      lon: need.number({ min: -180, max: 180 }),
      hectares: need.number({ min: 0, max: 100_000 }),
    }), { minItems: 1, maxItems: MAX_ROUTE_FIELDS }),
  },
  evaluate: input => planSwarmFieldRoute({
    ...input,
    fields: input.fields.map(field => ({ ...field, fieldName: field.fieldName ?? '' })),
  }),
})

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

export const FarmGovernanceAction = defineAssessment({
  name: 'FarmGovernanceAction',
  description: 'Check German BGB §594a land-lease notice deadlines and ArbZG harvest-crew shift limits',
  path: '/api/security/governance',
  limit: 'security-governance',
  fields: {
    leases: maybe.array(need.object({
      leaseId: need.string(),
      parcelName: need.string(),
      hectares: need.number({ min: 0, max: 100_000 }),
      annualRentEurHa: need.number({ min: 0, max: 1_000_000 }),
      leaseEndDateIso: need.timestamp(),
      noticeLeadDays: maybe.integer({ min: 1, max: 36_500 }),
    })),
    harvestShifts: maybe.array(need.object({
      workerName: need.string(),
      shiftHours: need.number({ min: 0, max: 24 }),
      breakMinutes: need.number({ min: 0, max: 1440 }),
      hoursRestSinceLastShift: need.number({ min: 0, max: 100_000 }),
    })),
  },
  evaluate: (input) => {
    if (!input.leases?.length && !input.harvestShifts?.length)
      throw new AssessmentRefusal('Give at least one lease in leases or one shift in harvestShifts.', ['leases', 'harvestShifts'])
    return evaluateFarmGovernance(input)
  },
})

export default MachineryEfficiencyAction
