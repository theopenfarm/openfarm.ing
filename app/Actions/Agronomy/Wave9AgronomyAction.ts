import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { PYRETHROID_MIX_NOTES } from '../../Support/agronomy/bee-protection-b1b4'
import { buildEudrAndCarbonDds, EUDR_COMMODITIES, EUDR_LAND_USES } from '../../Support/agronomy/eudr-carbon'
import { BLOOM_STAGES, evaluateOrchardFrostPlan, PERENNIAL_CROPS } from '../../Support/agronomy/orchard-frost'
import { computeVariableSeedingPlan } from '../../Support/agronomy/seeding-rate'
import { CHEMICAL_FAMILIES, DRIFT_REDUCTION_CLASSES, evaluateTankMixPlan, FORMULATIONS, RATE_UNITS } from '../../Support/agronomy/tank-mix'
import { listWaterPermits, recordWaterAbstraction, registerWaterPermit } from '../../Support/agronomy/water-permit'
import { AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

export const SeedingPlanAction = defineAssessment({
  name: 'SeedingPlanAction',
  description: 'Calculate TKG variable-rate seeding kg/ha, bags, and multi-zone seed plan',
  path: '/api/agronomy/seeding-plan',
  limit: 'agronomy-seeding',
  fields: {
    crop: need.string({ maxLength: 80 }),
    fieldHectares: need.number({ min: 0.01, max: 100_000 }),
    targetPlantsPerM2: need.number({ min: 1, max: 5000 }),
    thousandGrainWeightG: need.number({ min: 0.05, max: 2000 }),
    // A better lot or emergence than the real one would sow too thin.
    germinationPercent: need.number({ min: 1, max: 100 }),
    purityPercent: need.number({ min: 1, max: 100 }),
    fieldEmergenceLossPercent: need.number({ min: 0, max: 99 }),
    seedPriceEurPerKg: maybe.number({ min: 0 }),
    bagSizeKg: maybe.number({ min: 0.1 }),
    zoneMultipliers: maybe.array(need.object({
      zoneName: maybe.string({ maxLength: 80 }),
      sharePct: need.number({ min: 0, max: 100 }),
      rateMultiplier: need.number({ min: 0.1, max: 3 }),
    }), { minItems: 1, maxItems: 100 }),
  },
  evaluate: (input) => {
    try {
      return computeVariableSeedingPlan(input)
    }
    catch (error) {
      throw error instanceof RangeError ? new AssessmentRefusal(error.message) : error
    }
  },
})

export const TankMixAction = defineAssessment({
  name: 'TankMixAction',
  description: 'Verify chemical tank-mix compatibility, WALES order, water conditioning, and JKI anti-drift nozzles',
  path: '/api/agronomy/tank-mix',
  limit: 'agronomy-tank-mix',
  fields: {
    waterVolumeLHa: need.number({ min: 1, max: 5000 }),
    waterPh: need.number({ min: 0, max: 14 }),
    waterHardnessDh: need.number({ min: 0, max: 200 }),
    requiredDriftReductionPct: need.oneOf(DRIFT_REDUCTION_CLASSES),
    components: need.array(need.object({
      productName: need.string({ maxLength: 120 }),
      formulation: need.oneOf(FORMULATIONS),
      chemicalFamily: need.oneOf(CHEMICAL_FAMILIES),
      ratePerHa: need.number({ min: 0 }),
      unit: need.oneOf(RATE_UNITS),
    }), { minItems: 1, maxItems: 64 }),
    // Without the note a pyrethroid and azole mix is rated B1.
    pyrethroidMixNote: maybe.oneOf(PYRETHROID_MIX_NOTES),
  },
  evaluate: evaluateTankMixPlan,
})

export const EudrCarbonAction = defineAssessment({
  name: 'EudrCarbonAction',
  description: 'Generate SHA-256 sealed EU EUDR 2023/1115 geolocation DDS and soil carbon credit estimate',
  path: '/api/agronomy/eudr-carbon',
  limit: 'agronomy-eudr-carbon',
  perMinute: 40,
  fields: {
    farmName: need.string({ maxLength: 120 }),
    carbonPriceEurPerTonne: maybe.number({ min: 0 }),
    parcels: need.array(need.object({
      parcelId: need.string({ maxLength: 80 }),
      commodity: need.oneOf(EUDR_COMMODITIES),
      areaHectares: need.number({ min: 0.0001 }),
      centroidLat: need.number({ min: -90, max: 90 }),
      centroidLon: need.number({ min: -180, max: 180 }),
      landUsePriorTo2020Dec31: need.oneOf(EUDR_LAND_USES),
      // The engine asks for these where the regulation does, and holds the parcel back without them.
      forestDegradedAfter2020: maybe.boolean(),
      polygonCoordinates: maybe.array(need.position(), { minItems: 4, maxItems: 5000 }),
      // A practice that is not named earns no credit.
      noTillAdopted: maybe.boolean(),
      coverCropAdopted: maybe.boolean(),
      strawRetained: maybe.boolean(),
    }), { minItems: 1, maxItems: 200 }),
  },
  evaluate: buildEudrAndCarbonDds,
})

export const OrchardFrostAction = defineAssessment({
  name: 'OrchardFrostAction',
  description: 'Evaluate winter chill accumulation and size spring late-frost protection (drone mixing, sprinklers, candles)',
  path: '/api/agronomy/orchard-frost',
  limit: 'agronomy-orchard-frost',
  fields: {
    crop: need.oneOf(PERENNIAL_CROPS),
    hectares: need.number({ min: 0.01 }),
    accumulatedChillHoursBelow7C: need.number({ min: 0 }),
    bloomStage: need.oneOf(BLOOM_STAGES),
    forecastMinTempC: need.number({ min: -60, max: 60 }),
    inversionTempAt15mC: need.number({ min: -60, max: 60 }),
    frostDurationHours: need.number({ min: 0.1, max: 72 }),
    // Left out, the plan does not count on sprinklers.
    overheadSprinklerAvailable: maybe.boolean(),
  },
  evaluate: evaluateOrchardFrostPlan,
})

export const WaterPermitListAction = new Action({
  name: 'WaterPermitListAction',
  description: 'List seasonal Wasserrechtliche Erlaubnis water-abstraction permit utilization',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-water-permit-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({ ok: true, data: { permits: listWaterPermits(scoped.farmId) } }, { headers: scoped.headers })
  },
})

const PERMIT_SCOPE = {
  permitId: need.string({ maxLength: 48 }),
  seasonYear: need.integer({ min: 1900, max: 9999 }),
}
const PERMIT_FIELDS = { ...PERMIT_SCOPE, sourceName: need.string(), annualLimitM3: need.number({ min: 0 }) }
const METER_READING_FIELDS = { ...PERMIT_SCOPE, eventId: need.string({ maxLength: 128 }), addVolumeM3: need.number({ min: 0 }) }

export const WaterPermitRecordAction = new Action({
  name: 'WaterPermitRecordAction',
  description: 'Log irrigation pump abstraction volume against Wasserrechtliche Erlaubnis permit quota',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-water-permit-record', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    let res
    try {
      if (body.intent === 'register' || body.intent === 'amend') {
        const permit = parseAssessmentInput(PERMIT_FIELDS, body)
        if (!permit.ok)
          return assessmentRefusal(permit, scoped.headers)
        const data = registerWaterPermit({ ...permit.input, farmId: scoped.farmId, amend: body.intent === 'amend' })
        return Response.json({ ok: true, data }, { status: 201, headers: scoped.headers })
      }
      const reading = parseAssessmentInput(METER_READING_FIELDS, body)
      if (!reading.ok)
        return assessmentRefusal(reading, scoped.headers)
      if (body.annualLimitM3 != null || reading.input.seasonYear !== new Date().getUTCFullYear())
        throw new RangeError('Submit current-season meter readings separately from permit changes.')
      res = recordWaterAbstraction({ ...reading.input, farmId: scoped.farmId })
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return openFarmProblemResponse({ status: 422, code: 'invalid_water_record', title: 'Invalid permit or reading', detail: error.message })
    }
    if (!res.allowed) {
      return openFarmProblemResponse({
        status: 422,
        code: 'water_permit_quota_exceeded',
        title: 'Water abstraction quota exceeded',
        detail: res.reason ?? 'Quota exceeded.',
      })
    }
    return Response.json({ ok: true, data: res.permit }, { status: 201, headers: scoped.headers })
  },
})

export default SeedingPlanAction
