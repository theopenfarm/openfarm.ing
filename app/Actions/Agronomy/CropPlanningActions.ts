import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { BBCH_CROPS, forecastBbchStage } from '../../Support/agronomy/bbch-gdd'
import { buildAgriculturalDamageClaim, DAMAGE_CAUSES } from '../../Support/agronomy/damage-claim'
import { BRIEFING_CROPS, buildGroundedFarmBriefing } from '../../Support/agronomy/farm-copilot'
import { evaluateOilseedRapeAutumn } from '../../Support/agronomy/oilseed-rape-autumn'
import { computeVariableSeedingPlan } from '../../Support/agronomy/seeding-rate'
import { evaluateSpectralPass } from '../../Support/agronomy/spectral-indices'
import { analyzeStripTrial } from '../../Support/agronomy/strip-trial'
import { AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishRequest } from '../../Support/assessment'
import { holdingId } from '../../Support/farmer-ownership'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'

export const BbchForecastAction = defineAssessment({
  name: 'BbchForecastAction',
  description: 'Forecast BBCH 00-99 crop growth stage and BienSchV flowering bee lock from GDD',
  path: '/api/agronomy/bbch-forecast',
  limit: 'agronomy-bbch',
  fields: {
    crop: need.oneOf(BBCH_CROPS),
    accumulatedGdd: need.number({ min: 0 }),
  },
  evaluate: forecastBbchStage,
})

/** Surface reflectance; raw sensor counts are refused, because EVI and SAVI are not defined on them. */
const REFLECTANCE = { min: 0, max: 1.5 }

export const SpectralPassAction = defineAssessment({
  name: 'SpectralPassAction',
  description: 'Compute NDVI/NDRE/NDWI/EVI/SAVI indices and rank urgent drone scouting targets',
  path: '/api/agronomy/spectral',
  limit: 'agronomy-spectral',
  fields: {
    zones: need.array(need.object({
      zoneId: need.string({ maxLength: 80 }),
      fieldName: need.string({ maxLength: 120 }),
      areaHectares: need.number({ min: 0 }),
      red: need.number(REFLECTANCE),
      redEdge: need.number(REFLECTANCE),
      nir: need.number(REFLECTANCE),
      // Bands the engine reports as not measured: no EVI without blue, no NDWI without SWIR.
      blue: maybe.number(REFLECTANCE),
      green: maybe.number(REFLECTANCE),
      swir: maybe.number(REFLECTANCE),
      previousNdvi: maybe.number({ min: -1, max: 1 }),
    }), { minItems: 1, maxItems: 250 }),
  },
  evaluate: ({ zones }) => evaluateSpectralPass(zones),
})

export const DamageClaimAction = defineAssessment({
  name: 'DamageClaimAction',
  description: 'Build SHA-256 sealed Wildschaden (BJagdG §29/§34) or hail loss-adjustment claim dossier',
  path: '/api/agronomy/damage-claim',
  limit: 'agronomy-damage-claim',
  perMinute: 40,
  // A claim states the farm's own loss: every figure comes from the request.
  fields: {
    farmName: need.string({ maxLength: 120 }),
    fieldName: need.string({ maxLength: 120 }),
    crop: need.string({ maxLength: 80 }),
    cause: need.oneOf(DAMAGE_CAUSES),
    discoveredAtIso: need.timestamp(),
    expectedYieldTonnesHa: need.number({ min: 0 }),
    marketPriceEurPerTonne: need.number({ min: 0 }),
    // The engine asks for it once an area is lost outright.
    savedHarvestCostEurPerHa: maybe.number({ min: 0 }),
    polygons: need.array(need.object({
      label: maybe.string(),
      areaHectares: need.number({ min: 0 }),
      severityPct: need.number({ min: 0, max: 100 }),
      evidencePhotoSha256: maybe.string(),
    }), { minItems: 1, maxItems: 200 }),
    municipalityOrInsurer: maybe.string(),
  },
  evaluate: (input) => {
    try {
      return buildAgriculturalDamageClaim(input)
    }
    catch (error) {
      throw error instanceof RangeError ? new AssessmentRefusal(error.message) : error
    }
  },
})

/** Every reading is optional: the briefing says of each part it could not assess that it was not assessed. */
const BRIEFING_FIELDS = {
  question: maybe.string({ maxLength: 2000 }),
  ambientTempC: maybe.number({ min: -60, max: 60 }),
  relativeHumidityPct: maybe.number({ min: 0, max: 100 }),
  gustSpeedMs: maybe.number({ min: 0 }),
  rainMmH: maybe.number({ min: 0 }),
  visibilityM: maybe.number({ min: 0 }),
  dewPointC: maybe.number({ min: -80, max: 60 }),
  inversionPresent: maybe.boolean(),
  windSpeedMs: maybe.number({ min: 0 }),
  crop: maybe.oneOf(BRIEFING_CROPS),
  bbchStage: maybe.integer({ min: 0, max: 99 }),
  rainfall48hMm: maybe.number({ min: 0 }),
  leafWetnessHours48h: maybe.number({ min: 0, max: 48 }),
  tMinC: maybe.number({ min: -60, max: 60 }),
  tMaxC: maybe.number({ min: -60, max: 60 }),
  effectiveRainfallMm7d: maybe.number({ min: 0 }),
  soilAvailableWaterCapacityMm: maybe.number({ min: 1, max: 1000 }),
  currentSoilWaterPercentNfk: maybe.number({ min: 0, max: 100 }),
  slurryH2sPpm: maybe.number({ min: 0 }),
  slurryO2Pct: maybe.number({ min: 0, max: 100 }),
}

publishRequest('/api/agronomy/briefing', { fieldId: maybe.integer({ min: 1 }), ...BRIEFING_FIELDS })

export const GroundedBriefingAction = new Action({
  name: 'GroundedBriefingAction',
  description: 'Compose a zero-hallucination cited farm morning briefing from verified safety and agronomy engines',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-briefing', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const parsed = parseAssessmentInput(BRIEFING_FIELDS, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed, scoped.headers)

    // The briefing covers the field asked about, and only one on this holding.
    let fieldId: number | undefined
    if (body.fieldId !== undefined && body.fieldId !== null && String(body.fieldId).trim() !== '') {
      const requested = holdingId(body.fieldId)
      const field = requested
        ? await db.selectFrom('fields').select('id').where('id', '=', requested).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).executeTakeFirst()
        : undefined
      if (!field)
        return Response.json({ ok: false, error: 'No such field on this holding.' }, { status: 404, headers: scoped.headers })
      fieldId = requested!
    }

    // The sun's strength, and so the crop's thirst, follows from the day and
    // the latitude: the field's own, or any mapped field's of the holding.
    const mapped = await db.selectFrom('fields').select(['id', 'latitude']).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).where('latitude', 'is not', null).orderBy('id', 'asc').execute()
    const latitude = (mapped.find(field => Number(field.id) === fieldId) ?? mapped[0])?.latitude

    const data = buildGroundedFarmBriefing({
      ...parsed.input,
      dateIso: new Date().toISOString(),
      latitude: latitude === undefined || latitude === null ? undefined : Number(latitude),
      farmId: scoped.farmId,
      farmName: String(scoped.farmName ?? 'Open Farming Holding'),
      fieldId,
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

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

export const StripTrialAction = defineAssessment({
  name: 'StripTrialAction',
  description: 'Run paired t-test yield significance and net ROI analysis on split-field strip trials',
  path: '/api/agronomy/strip-trial',
  limit: 'agronomy-strip-trial',
  fields: {
    trialName: maybe.string({ maxLength: 120 }),
    cropPriceEurPerDt: need.number({ min: 0 }),
    extraTreatmentCostEurHa: need.number({ min: 0 }),
    pairs: need.array(need.object({
      stripLabel: maybe.string(),
      controlYieldDtHa: need.number({ min: 0 }),
      treatmentYieldDtHa: need.number({ min: 0 }),
    }), { minItems: 2, maxItems: 500 }),
  },
  evaluate: input => analyzeStripTrial({ ...input, trialName: input.trialName ?? '' }),
})

export const OilseedRapeAutumnAction = defineAssessment({
  name: 'OilseedRapeAutumnAction',
  description: 'Audit winter oilseed rape (Winterraps) rosette readiness, flea-beetle pan counts, and Phoma lingam threshold',
  path: '/api/agronomy/oilseed-rape',
  limit: 'agronomy-oilseed-rape',
  fields: {
    parcelName: maybe.string(),
    leafCount: need.number({ min: 0 }),
    rootCollarDiameterMm: need.number({ min: 0 }),
    epicotylLengthCm: need.number({ min: 0 }),
    fleaBeetlesPerYellowPan3Weeks: need.number({ min: 0 }),
    phomaLeafSpotIncidencePct: need.number({ min: 0, max: 100 }),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateOilseedRapeAutumn({ parcelName, ...input }),
})
