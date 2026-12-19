import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateDroneNoiseBudget } from '../../Support/fleet/noise-budget'
import { evaluateAquaculturePond } from '../../Support/herding/aquaculture-pond'
import { evaluateLivestockTransport } from '../../Support/herding/livestock-transport'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { listHoldingCanaries, mintHoldingCanaryToken, verifyDockMtlsPin } from '../../Support/security/canary-mtls'
import { listEdgeDevices } from '../../Support/security/edge-enrollment'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const LivestockTransportAction = new Action({
  name: 'LivestockTransportAction',
  description: 'Verify EU Reg. 1/2005 livestock transport floor space, journey hours, and 30 C heat ban',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-transport', 60).per('minute')
    const body = getBody(request)
    const data = evaluateLivestockTransport({
      species: (body.species ?? 'cattle') as 'cattle' | 'pigs' | 'sheep' | 'horses',
      headCount: Number(body.headCount ?? 12),
      averageLiveweightKg: Number(body.averageLiveweightKg ?? 580),
      trailerFloorAreaM2: Number(body.trailerFloorAreaM2 ?? 22),
      plannedJourneyHours: Number(body.plannedJourneyHours ?? 4),
      ambientTempC: Number(body.ambientTempC ?? 21),
      type2VentilatedVehicle: Boolean(body.type2VentilatedVehicle),
      fitToTravelVetChecked: body.fitToTravelVetChecked === true,
    })
    return Response.json({ ok: true, data })
  },
})

export const AquaculturePondAction = new Action({
  name: 'AquaculturePondAction',
  description: 'Monitor farm pond dissolved oxygen (DO) and unionized toxic NH3 for carp/trout/zander',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-aquaculture', 60).per('minute')
    const body = getBody(request)
    const data = evaluateAquaculturePond({
      pondName: String(body.pondName ?? 'Mill Carp Pond 1'),
      species: (body.species ?? 'carp') as 'carp' | 'trout' | 'zander',
      waterTempC: Number(body.waterTempC ?? 20),
      dissolvedOxygenMgL: Number(body.dissolvedOxygenMgL ?? 6.2),
      waterPh: Number(body.waterPh ?? 7.6),
      totalAmmoniaTanMgL: Number(body.totalAmmoniaTanMgL ?? 0.4),
    })
    return Response.json({ ok: true, data })
  },
})

export const NoiseBudgetAction = new Action({
  name: 'NoiseBudgetAction',
  description: 'Evaluate drone fleet TA Laerm dB(A) dwelling attenuation and nighttime quiet-hours limits',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-noise-budget', 60).per('minute')
    const body = getBody(request)
    const data = evaluateDroneNoiseBudget({
      aircraftSourceLwaDb: Number(body.aircraftSourceLwaDb ?? 86),
      distanceToNearestDwellingM: Number(body.distanceToNearestDwellingM ?? 120),
      localHour24: Number(body.localHour24 ?? 10),
      flightMinutesPerDay: body.flightMinutesPerDay !== undefined ? Number(body.flightMinutesPerDay) : undefined,
      villageZone: (body.villageZone ?? 'mixed_rural_dorfgebiet') as 'pure_residential' | 'mixed_rural_dorfgebiet',
    })
    return Response.json({ ok: true, data })
  },
})

export const CanaryListAction = new Action({
  name: 'CanaryListAction',
  description: 'List active honey-token canary tripwires planted for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-canary-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({ ok: true, data: { canaries: listHoldingCanaries(scoped.farmId) } }, { headers: scoped.headers })
  },
})

export const CanaryMintAction = new Action({
  name: 'CanaryMintAction',
  description: 'Mint an inert honey-token canary credential (of_canary_...) that alerts immediately if presented',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-canary-mint', 20).per('hour')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const minted = mintHoldingCanaryToken(scoped.farmId, String(body.placementLabel ?? 'Offsite backup decoy'))
    return Response.json({ ok: true, data: minted }, { status: 201, headers: scoped.headers })
  },
})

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
    const body = getBody(request)
    // Load mTLS certificate pins strictly from the holding's server-side enrolled edge device registry.
    const pinnedSha256List = listEdgeDevices(scoped.farmId)
      .filter(d => d.status === 'active')
      .map(d => d.fingerprintSha256)
    const result = verifyDockMtlsPin({
      presentedSha256: String(body.presentedSha256 ?? ''),
      pinnedSha256List,
      certNotAfterIso: body.certNotAfterIso ? String(body.certNotAfterIso) : undefined,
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

export default LivestockTransportAction
