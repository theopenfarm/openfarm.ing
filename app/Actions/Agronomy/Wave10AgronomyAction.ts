import { db } from '@stacksjs/database'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateCropRotation, ROTATION_CROPS } from '../../Support/agronomy/crop-rotation'
import { calculateGrainDrying, DRYING_CROPS } from '../../Support/agronomy/grain-drying'
import { evaluateSilageAndBiogas } from '../../Support/agronomy/silage-biogas'
import { evaluateSlurrySpreadingGate, SLURRY_APPLICATION_METHODS, SLURRY_CROPS, SLURRY_LAND_COVERS } from '../../Support/agronomy/slurry-spreading'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { evaluateDairyTankPickup } from '../../Support/herding/dairy-tank'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'

export const SlurrySpreadingAction = defineAssessment({
  name: 'SlurrySpreadingAction',
  description: 'Check slurry spreading against the German DueV: closed periods, red areas, incorporation, technique, slope and water distance',
  path: '/api/agronomy/slurry-gate',
  limit: 'agronomy-slurry-gate',
  fields: {
    dateIso: need.timestamp(),
    landCover: need.oneOf(SLURRY_LAND_COVERS),
    applicationMethod: need.oneOf(SLURRY_APPLICATION_METHODS),
    nRateKgHa: need.number({ min: 0, max: 1000 }),
    soilFrozen: need.boolean(),
    snowCovered: need.boolean(),
    waterlogged: need.boolean(),
    slopePercent: need.number({ min: 0, max: 100 }),
    distanceToWaterwayM: need.number({ min: 0 }),
    nitratePollutedArea: need.boolean(),
    // These decide only for some fields and dates. The engine names the ones it needs and holds the spreading back.
    lastMainCropHarvestDateIso: maybe.timestamp(),
    crop: maybe.oneOf(SLURRY_CROPS),
    sowingDateIso: maybe.timestamp(),
    ammoniumNRateKgHa: maybe.number({ min: 0, max: 1000 }),
    autumnNitrogenNeedDocumented: maybe.boolean(),
    catchCropUsedAsFeed: maybe.boolean(),
    availableSoilNitrogenKgHa: maybe.number({ min: 0, max: 1000 }),
    precedingCatchCropConditionMet: maybe.boolean(),
    plannedIncorporationMinutes: maybe.number({ min: 0 }),
    preciseEdgeEquipment: maybe.boolean(),
    sufficientGroundCover: maybe.boolean(),
    airTempC: maybe.number({ min: -40, max: 60 }),
    windSpeedMs: maybe.number({ min: 0, max: 80 }),
  },
  evaluate: evaluateSlurrySpreadingGate,
})

export const CropRotationAction = defineAssessment({
  name: 'CropRotationAction',
  description: 'Audit multi-year Fruchtfolge break-crop intervals and EU GAEC 7 crop rotation compliance',
  path: '/api/agronomy/crop-rotation',
  limit: 'agronomy-crop-rotation',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    previousCropsOldestFirst: need.array(need.oneOf(ROTATION_CROPS), { maxItems: 25 }),
    proposedNextCrop: need.oneOf(ROTATION_CROPS),
    catchCropGrownBetween: maybe.boolean(),
  },
  evaluate: input => evaluateCropRotation({ ...input, fieldName: input.fieldName ?? '' }),
})

export const GrainDryingAction = defineAssessment({
  name: 'GrainDryingAction',
  description: 'Calculate grain drying shrinkage, thermal kWh/EUR cost, and safe psychrometric EMC aeration gate',
  path: '/api/agronomy/grain-drying',
  limit: 'agronomy-grain-drying',
  fields: {
    crop: need.oneOf(DRYING_CROPS),
    wetTonnes: need.number({ min: 0.01 }),
    initialMoisturePct: need.number({ min: 5, max: 45 }),
    targetMoisturePct: maybe.number({ min: 5, max: 25 }),
    energyPriceEurPerKwh: maybe.number({ min: 0 }),
    ambientTempC: maybe.number({ min: -40, max: 60 }),
    ambientRhPct: maybe.number({ min: 0, max: 100 }),
  },
  evaluate: calculateGrainDrying,
})

export const SilageBiogasAction = defineAssessment({
  name: 'SilageBiogasAction',
  description: 'Evaluate Fahrsilo silage compaction density, aerobic feed-out speed, and biogas CH4 yield',
  path: '/api/agronomy/silage-biogas',
  limit: 'agronomy-silage-biogas',
  fields: {
    substrate: need.oneOf(['maize_silage', 'grass_silage', 'whole_crop_cereal']),
    clampWidthM: need.number({ min: 0.1 }),
    clampHeightM: need.number({ min: 0.1 }),
    clampLengthM: need.number({ min: 0.1 }),
    freshMassTonnes: need.number({ min: 0.01 }),
    dryMatterPct: need.number({ min: 1, max: 100 }),
    dailyFeedOutTonnes: need.number({ min: 0.01 }),
    season: need.oneOf(['winter', 'summer']),
    organicDmPct: maybe.number({ min: 1, max: 100 }),
  },
  evaluate: evaluateSilageAndBiogas,
})

const DAIRY_TANK_FIELDS = {
  herdId: need.integer({ min: 1 }),
  tankId: need.string({ maxLength: 80 }),
  sampledAtIso: need.timestamp(),
  volumeLiters: need.number({ min: 0.1 }),
  tankTempC: need.number({ min: -10, max: 60 }),
  minutesSinceMilkingEnd: need.number({ min: 0 }),
  somaticCellCountPerMl: need.number({ min: 0 }),
  totalBacterialCountPerMl: need.number({ min: 0 }),
  freezingPointC: maybe.number({ min: -2, max: 0.5 }),
  dailyCollection: maybe.boolean(),
  processedWithinTwoHours: maybe.boolean(),
  // The legal limits hold for these rolling averages; one high sample alone does not stop the milk.
  somaticCellAverage3MonthsPerMl: maybe.number({ min: 0 }),
  plateCountAverage2MonthsPerMl: maybe.number({ min: 0 }),
  // When the authority was told of a breached average: from then on there are three months to correct it.
  limitBreachNotifiedAtIso: maybe.timestamp(),
}

export const DairyTankPickupAction = new Action({
  name: 'DairyTankPickupAction',
  description: 'Verify bulk-tank SCC/TBC/freezing point/cooling curve and active TAMG milk withdrawal before dairy pickup',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('herding-dairy-tank', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string }, 'fmis:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const parsed = parseAssessmentInput(DAIRY_TANK_FIELDS, { ...body, herdId: body.herdId ?? body.herd_id })
    if (!parsed.ok)
      return assessmentRefusal(parsed, scoped.headers)
    const { herdId } = parsed.input
    try {
      const existingHerd = await db.selectFrom('herds').selectAll().where('id', '=', herdId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingHerd || Number(existingHerd.farm_id) !== scoped.farmId) {
        return Response.json({ ok: false, message: 'Specified herdId does not belong to this holding.' }, { status: 403, headers: scoped.headers })
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Herd lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }
    const data = evaluateDairyTankPickup({
      ...parsed.input,
      farmId: scoped.farmId,
      // Always pin server UTC timestamp so callers cannot spoof past/future dates to bypass active TAMG milk withdrawal locks.
      checkedAtIso: new Date().toISOString(),
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

export default SlurrySpreadingAction
