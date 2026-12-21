import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateMachineryEfficiency } from '../../Support/fleet/machinery-efficiency'
import { planSwarmFieldRoute } from '../../Support/fleet/swarm-router'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { evaluateFarmGovernance } from '../../Support/security/farm-governance'
import { verifyEdgeFirmwarePreTakeoff } from '../../Support/security/firmware-guard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'
import { pemFromEnv } from '../../Support/security/pem-env'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const MachineryEfficiencyAction = new Action({
  name: 'MachineryEfficiencyAction',
  description: 'Evaluate ISOBUS tractor wheel-slip, tire pressure, fuel burn, and combine sieve grain loss',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-machinery-efficiency', 60).per('minute')
    const body = getBody(request)
    const data = evaluateMachineryEfficiency({
      machineName: String(body.machineName ?? 'Fendt 724 Vario'),
      machineKind: (body.machineKind ?? 'tractor_tillage') as 'tractor_tillage' | 'tractor_seeding' | 'combine_harvester',
      wheelSlipPct: Number(body.wheelSlipPct ?? 11),
      currentTirePressureBar: Number(body.currentTirePressureBar ?? 1.6),
      fuelLitersPerHa: Number(body.fuelLitersPerHa ?? 14.2),
      idleTimePct: Number(body.idleTimePct ?? 12),
      combineGrainLossPct: body.combineGrainLossPct !== undefined ? Number(body.combineGrainLossPct) : undefined,
      expectedYieldTonnesHa: body.expectedYieldTonnesHa !== undefined ? Number(body.expectedYieldTonnesHa) : undefined,
      grainPriceEurPerTonne: body.grainPriceEurPerTonne !== undefined ? Number(body.grainPriceEurPerTonne) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const SwarmRouteAction = new Action({
  name: 'SwarmRouteAction',
  description: 'Optimize multi-field drone visit order (TSP + 2-opt) and crosswind-aligned flight track heading',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-swarm-route', 60).per('minute')
    const body = getBody(request)
    // A route is planned for the dock and fields the caller gives, never for invented ones.
    if (!Array.isArray(body.fields) || body.fields.length === 0 || body.dockLat === undefined || body.dockLon === undefined)
      return Response.json({ ok: false, message: 'Provide dockLat, dockLon and at least one field with lat, lon and hectares.' }, { status: 422 })
    let data
    try {
      data = planSwarmFieldRoute({
        dockLat: Number(body.dockLat),
        dockLon: Number(body.dockLon),
        windFromDeg: body.windFromDeg !== undefined ? Number(body.windFromDeg) : 270,
        hectaresPerBattery: body.hectaresPerBattery !== undefined ? Number(body.hectaresPerBattery) : 18,
        fields: body.fields.slice(0, 200),
      })
    }
    catch (error) {
      return Response.json({ ok: false, message: error instanceof Error ? error.message : 'Invalid route request.' }, { status: 422 })
    }
    return Response.json({ ok: true, data })
  },
})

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
    const body = getBody(request)
    const pinnedKey = pemFromEnv('OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM')
    if (!pinnedKey) {
      return openFarmProblemResponse({
        status: 503,
        code: 'firmware_trust_anchor_missing',
        title: 'Firmware trust anchor not configured',
        detail: 'OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM must be pinned on the server before verifying edge firmware.',
      })
    }
    if (!body.manifest || typeof body.manifest !== 'object' || Array.isArray(body.manifest)) {
      return openFarmProblemResponse({
        status: 422,
        code: 'missing_firmware_manifest',
        title: 'Missing firmware manifest',
        detail: 'Provide a signed firmware manifest object.',
      })
    }
    const result = verifyEdgeFirmwarePreTakeoff(body.manifest, pinnedKey, {
      expectedDeviceClass: body.expectedDeviceClass ? String(body.expectedDeviceClass) : undefined,
      expectedArtifactSha256: body.expectedArtifactSha256 ? String(body.expectedArtifactSha256) : undefined,
      minVersion: body.minVersion ? String(body.minVersion) : undefined,
    })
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

export const FarmGovernanceAction = new Action({
  name: 'FarmGovernanceAction',
  description: 'Check German BGB §594a land-lease notice deadlines and ArbZG harvest-crew shift limits',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-governance', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFarmGovernance({
      leases: Array.isArray(body.leases) ? body.leases.slice(0, 200) : [],
      harvestShifts: Array.isArray(body.harvestShifts) ? body.harvestShifts.slice(0, 200) : [],
    })
    return Response.json({ ok: true, data })
  },
})

export default MachineryEfficiencyAction
