import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateDroneNoiseBudget, NOISE_ZONES } from '../../Support/fleet/noise-budget'
import { evaluateAquaculturePond, POND_SPECIES } from '../../Support/herding/aquaculture-pond'
import { evaluateLivestockTransport, TRANSPORT_PURPOSES, TRANSPORT_SPECIES } from '../../Support/herding/livestock-transport'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { listHoldingCanaries, mintHoldingCanaryToken, verifyDockMtlsPin } from '../../Support/security/canary-mtls'
import { listEdgeDevices } from '../../Support/security/edge-enrollment'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

export const LivestockTransportAction = defineAssessment({
  name: 'LivestockTransportAction',
  description: 'Verify EU Reg. 1/2005 livestock transport floor space, journey hours by species, age and purpose, and the 30 C heat ban',
  path: '/api/herding/transport-check',
  limit: 'herding-transport',
  fields: {
    species: need.oneOf(TRANSPORT_SPECIES),
    headCount: need.integer({ min: 1, max: 100_000 }),
    averageLiveweightKg: need.number({ min: 0.1, max: 2000 }),
    trailerFloorAreaM2: need.number({ min: 0.1, max: 1000 }),
    plannedJourneyHours: need.number({ min: 0, max: 1000 }),
    ambientTempC: need.number({ min: -60, max: 60 }),
    // Each of these is judged the stricter way when it is not given.
    type2VentilatedVehicle: maybe.boolean(),
    fitToTravelVetChecked: maybe.boolean(),
    unshornOrPregnant: maybe.boolean(),
    unweaned: maybe.boolean(),
    youngestAgeDays: maybe.integer({ min: 0, max: 20_000 }),
    withMother: maybe.boolean(),
    distanceKm: maybe.number({ min: 0, max: 20_000 }),
    purpose: maybe.oneOf(TRANSPORT_PURPOSES),
    crossBorder: maybe.boolean(),
    ownAnimalsWithin50Km: maybe.boolean(),
    continuousWater: maybe.boolean(),
    longJourneyAuthorisation: maybe.boolean(),
  },
  evaluate: evaluateLivestockTransport,
})

export const AquaculturePondAction = defineAssessment({
  name: 'AquaculturePondAction',
  description: 'Monitor farm pond dissolved oxygen (DO) and unionized toxic NH3 for carp/trout/zander',
  path: '/api/herding/aquaculture',
  limit: 'herding-aquaculture',
  fields: {
    pondName: maybe.string({ maxLength: 120 }),
    species: need.oneOf(POND_SPECIES),
    waterTempC: need.number({ min: -2, max: 45 }),
    dissolvedOxygenMgL: need.number({ min: 0, max: 60 }),
    waterPh: need.number({ min: 0, max: 14 }),
    totalAmmoniaTanMgL: need.number({ min: 0, max: 10_000 }),
  },
  evaluate: input => evaluateAquaculturePond({ ...input, pondName: input.pondName ?? '' }),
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

    const parsed = parseAssessmentInput({ placementLabel: need.string({ maxLength: 120 }) }, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const minted = mintHoldingCanaryToken(scoped.farmId, parsed.input.placementLabel)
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
    const parsed = parseAssessmentInput({ presentedSha256: need.string(), certNotAfterIso: maybe.timestamp() }, jsonBodyOf(request))
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    // Load mTLS certificate pins strictly from the holding's server-side enrolled edge device registry.
    const pinnedSha256List = listEdgeDevices(scoped.farmId)
      .filter(d => d.status === 'active')
      .map(d => d.fingerprintSha256)
    const result = verifyDockMtlsPin({
      ...parsed.input,
      pinnedSha256List,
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
