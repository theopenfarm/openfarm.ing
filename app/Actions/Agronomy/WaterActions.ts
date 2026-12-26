import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { computeSoilWaterBalance, WATER_BALANCE_CROPS } from '../../Support/agronomy/evapotranspiration'
import { evaluateFloodHydrology } from '../../Support/agronomy/flood-hydrology'
import { evaluateIrrigationSalinity } from '../../Support/agronomy/irrigation-salinity'
import { evaluateRainwaterHarvest } from '../../Support/agronomy/rainwater-harvest'
import { listWaterPermits, recordWaterAbstraction, registerWaterPermit } from '../../Support/agronomy/water-permit'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishOperations } from '../../Support/assessment'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

export const WaterBalanceAction = defineAssessment({
  name: 'WaterBalanceAction',
  description: 'Compute FAO-56 Hargreaves ET0 and soil nFK deficit irrigation schedule',
  path: '/api/agronomy/water-balance',
  limit: 'agronomy-water-balance',
  fields: {
    crop: need.oneOf(WATER_BALANCE_CROPS),
    bbchStage: need.integer({ min: 0, max: 99 }),
    tMinC: need.number({ min: -40, max: 60 }),
    tMaxC: need.number({ min: -40, max: 60 }),
    // The day and place give the sun's strength. Left out, the engine takes the midsummer maximum and says so.
    dateIso: maybe.timestamp(),
    latitude: maybe.number({ min: -90, max: 90 }),
    extraterrestrialRadiationMmDay: maybe.number({ min: 0.1, max: 20 }),
    effectiveRainfallMm7d: need.number({ min: 0 }),
    soilAvailableWaterCapacityMm: need.number({ min: 1, max: 1000 }),
    currentSoilWaterPercentNfk: need.number({ min: 0, max: 100 }),
  },
  evaluate: computeSoilWaterBalance,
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

publishOperations('/api/agronomy/water-permits', 'intent', { reading: METER_READING_FIELDS, register: PERMIT_FIELDS, amend: PERMIT_FIELDS })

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

export const FloodHydrologyAction = defineAssessment({
  name: 'FloodHydrologyAction',
  description: 'Compute USDA SCS Curve-Number storm runoff, levee breach ETA, and floodplain herd evacuation alert',
  path: '/api/agronomy/flood-hydrology',
  limit: 'agronomy-flood-hydrology',
  fields: {
    catchmentHectares: need.number({ min: 0.01 }),
    forecastRainfallMm24h: need.number({ min: 0, max: 2000 }),
    soilGroup: need.oneOf(['A', 'B', 'C', 'D']),
    antecedentMoisture: need.oneOf(['AMC_I_DRY', 'AMC_II_NORMAL', 'AMC_III_WET']),
    riverGaugeCm: need.number(),
    leveeCrestCm: need.number(),
    riverRiseCmPerHour: need.number(),
    livestockPresentInFloodplain: need.boolean(),
    polderPumpsOnline: need.integer({ min: 0 }),
    polderPumpsRequired: need.integer({ min: 0 }),
  },
  evaluate: evaluateFloodHydrology,
})

export const IrrigationSalinityAction = defineAssessment({
  name: 'IrrigationSalinityAction',
  description: 'Compute FAO-29 Sodium Adsorption Ratio (SAR), leaching fraction, and drip-emitter fouling hazard',
  path: '/api/agronomy/irrigation-salinity',
  limit: 'agronomy-irrigation-salinity',
  fields: {
    ecwDsPerM: need.number({ min: 0 }),
    naMeqPerL: need.number({ min: 0 }),
    caMeqPerL: need.number({ min: 0 }),
    mgMeqPerL: need.number({ min: 0 }),
    cropThresholdEceDsPerM: need.number({ min: 0.01 }),
    waterPh: need.number({ min: 0, max: 14 }),
    ironMgPerL: need.number({ min: 0 }),
    bicarbonateMeqPerL: need.number({ min: 0 }),
    suspendedSolidsMgPerL: need.number({ min: 0 }),
  },
  evaluate: evaluateIrrigationSalinity,
})

export const RainwaterHarvestAction = defineAssessment({
  name: 'RainwaterHarvestAction',
  description: 'Size roof rainwater harvesting catchment, first-flush diverter, cistern autonomy, and potable savings',
  path: '/api/agronomy/rainwater-harvest',
  limit: 'agronomy-rainwater',
  fields: {
    roofAreaM2: need.number({ min: 0.1 }),
    roofMaterial: need.oneOf(['metal_or_glass', 'clay_tile', 'green_roof']),
    annualRainfallMm: need.number({ min: 0 }),
    cisternCapacityM3: need.number({ min: 0.01 }),
    currentCisternFillM3: need.number({ min: 0 }),
    dailyWaterDemandM3: need.number({ min: 0.001 }),
    potableWaterEurPerM3: need.number({ min: 0 }),
  },
  evaluate: evaluateRainwaterHarvest,
})
