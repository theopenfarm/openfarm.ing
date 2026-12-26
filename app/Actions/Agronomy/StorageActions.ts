import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { evaluateBiogasFermenter } from '../../Support/agronomy/biogas-fermenter'
import { COLD_CHAIN_PRODUCTS, evaluateColdChainReefer } from '../../Support/agronomy/cold-chain-reefer'
import { evaluateColdStorageTuber } from '../../Support/agronomy/cold-storage-tuber'
import { evaluateGrainBakingQuality } from '../../Support/agronomy/grain-baking-quality'
import { calculateGrainDrying, DRYING_CROPS } from '../../Support/agronomy/grain-drying'
import { evaluateSilageAndBiogas } from '../../Support/agronomy/silage-biogas'
import { evaluateSiloCo2Aeration } from '../../Support/agronomy/silo-co2-aeration'
import { evaluateWoodchipBiomass } from '../../Support/agronomy/woodchip-biomass'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishRequest } from '../../Support/assessment'
import { evaluateDairyTankPickup } from '../../Support/herding/dairy-tank'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'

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

publishRequest('/api/herding/dairy-tank', DAIRY_TANK_FIELDS)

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

export const ColdStorageTuberAction = defineAssessment({
  name: 'ColdStorageTuberAction',
  description: 'Monitor potato and root-crop CA cold storage for acrylamide sweetening, CO2 blackheart, and dew point',
  path: '/api/agronomy/cold-storage',
  limit: 'agronomy-cold-storage',
  fields: {
    cropUse: need.oneOf(['table_potato', 'processing_chips', 'seed_potato', 'onion_carrot']),
    stage: need.oneOf(['curing', 'cooling_ramp', 'holding', 'reconditioning']),
    storeTempC: need.number({ min: -40, max: 50 }),
    coolingRateCPerDay: need.number({ min: 0, max: 50 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    co2Ppm: need.number({ min: 0, max: 1_000_000 }),
    roofSurfaceTempC: need.number({ min: -50, max: 60 }),
    daysSinceSproutTreatment: need.number({ min: 0 }),
  },
  evaluate: evaluateColdStorageTuber,
})

export const ColdChainReeferAction = defineAssessment({
  name: 'ColdChainReeferAction',
  description: 'Evaluate EN 12830 reefer cold-chain excursions, Arrhenius Mean Kinetic Temperature, and HACCP quarantine',
  path: '/api/agronomy/cold-chain',
  limit: 'agronomy-cold-chain',
  fields: {
    product: need.oneOf(COLD_CHAIN_PRODUCTS),
    tempSamplesC: need.array(need.number(), { minItems: 1, maxItems: 10_000 }),
    sampleIntervalMinutes: need.number({ min: 0.01 }),
  },
  evaluate: evaluateColdChainReefer,
})

export const BiogasFermenterAction = defineAssessment({
  name: 'BiogasFermenterAction',
  description: 'Monitor biogas digester FOS/TAC acidosis ratio, cleaned H2S desulfurization, and gasholder flare safety',
  path: '/api/agronomy/biogas-fermenter',
  limit: 'agronomy-biogas',
  fields: {
    regime: need.oneOf(['mesophilic', 'thermophilic']),
    digesterTempC: need.number({ min: -40, max: 100 }),
    fosMgPerL: need.number({ min: 0 }),
    tacMgPerL: need.number({ min: 0 }),
    rawBiogasH2sPpm: need.number({ min: 0 }),
    cleanedBiogasH2sPpm: need.number({ min: 0 }),
    methanePct: need.number({ min: 0, max: 100 }),
    gasholderFillPct: need.number({ min: 0, max: 120 }),
  },
  evaluate: evaluateBiogasFermenter,
})

export const WoodchipBiomassAction = defineAssessment({
  name: 'WoodchipBiomassAction',
  description: 'Grade wood-chip biomass (ISO 17225-4), compute kWh/Srm, and detect pile self-heating fire risk',
  path: '/api/agronomy/woodchip-biomass',
  limit: 'agronomy-woodchip',
  fields: {
    speciesGroup: need.oneOf(['spruce_softwood', 'beech_oak_hardwood']),
    moisturePct: need.number({ min: 0, max: 99 }),
    ashPct: need.number({ min: 0, max: 100 }),
    bulkVolumeSrm: need.number({ min: 0 }),
    pileCoreTempC: need.number({ min: -40, max: 300 }),
    heatingOilEurPerLiter: need.number({ min: 0 }),
  },
  evaluate: evaluateWoodchipBiomass,
})

export const GrainBakingQualityAction = defineAssessment({
  name: 'GrainBakingQualityAction',
  description: 'Classify German milling wheat grade (E/A/B/C/Feed), check Hagberg Falling Number, and compute net EUR/t value',
  path: '/api/agronomy/grain-quality',
  limit: 'agronomy-grain-quality',
  fields: {
    lotId: maybe.string(),
    crudeProteinPct: need.number({ min: 0, max: 100 }),
    hagbergFallingNumberSec: need.number({ min: 0 }),
    zelenySedimentationMl: need.number({ min: 0 }),
    hectoliterWeightKgHl: need.number({ min: 1, max: 150 }),
    moisturePct: need.number({ min: 0, max: 99 }),
    baseMarketPriceEurPerTonne: need.number({ min: 0 }),
    tonnes: need.number({ min: 0 }),
  },
  evaluate: ({ lotId = '', ...input }) => evaluateGrainBakingQuality({ lotId, ...input }),
})

export const SiloCo2AerationAction = defineAssessment({
  name: 'SiloCo2AerationAction',
  description: 'Detect grain bin spoilage via headspace CO2 and gate cooling aeration fans by ambient dew point',
  path: '/api/agronomy/silo-co2',
  limit: 'agronomy-silo-co2',
  fields: {
    siloId: maybe.string(),
    headspaceCo2Ppm: need.number({ min: 0, max: 1_000_000 }),
    grainTempC: need.number({ min: -50, max: 80 }),
    grainMoisturePct: need.number({ min: 0, max: 100 }),
    ambientTempC: need.number({ min: -50, max: 80 }),
    ambientRelativeHumidityPct: need.number({ min: 0, max: 100 }),
  },
  evaluate: ({ siloId = '', ...input }) => evaluateSiloCo2Aeration({ siloId, ...input }),
})
