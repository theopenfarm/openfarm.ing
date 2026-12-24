import { evaluateApiaryAndPollinators, SPRAY_BEE_CLASSES } from '../../Support/agronomy/apiary-pollinator'
import { evaluateAsparagusRidge } from '../../Support/agronomy/asparagus-ridge'
import { evaluateForestryAndWildfire, FOREST_SPECIES } from '../../Support/agronomy/forestry-wildfire'
import { evaluateGreenhouseClimate, GREENHOUSE_CROPS } from '../../Support/agronomy/greenhouse-vpd'
import { evaluateHopsTrellis } from '../../Support/agronomy/hops-trellis'
import { BLOOM_STAGES, evaluateOrchardFrostPlan, PERENNIAL_CROPS } from '../../Support/agronomy/orchard-frost'
import { evaluatePomeFruitStreif } from '../../Support/agronomy/pome-fruit-streif'
import { evaluateSoftFruitTunnel } from '../../Support/agronomy/soft-fruit-tunnel'
import { evaluateSugarBeetClamp } from '../../Support/agronomy/sugar-beet-clamp'
import { evaluateViticultureStatus } from '../../Support/agronomy/viticulture'
import { defineAssessment, maybe, need } from '../../Support/assessment'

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

export const GreenhouseVpdAction = defineAssessment({
  name: 'GreenhouseVpdAction',
  description: 'Evaluate greenhouse VPD, dew-point Botrytis condensation margin, and CO2 enrichment dosing',
  path: '/api/agronomy/greenhouse-vpd',
  limit: 'agronomy-greenhouse-vpd',
  fields: {
    houseName: maybe.string({ maxLength: 120 }),
    crop: maybe.oneOf(GREENHOUSE_CROPS),
    airTempC: need.number({ min: -40, max: 70 }),
    leafTempC: need.number({ min: -40, max: 70 }),
    relativeHumidityPct: need.number({ min: 1, max: 100 }),
    co2Ppm: need.number({ min: 0, max: 10_000 }),
    roofVentOpenPct: need.number({ min: 0, max: 100 }),
  },
  evaluate: input => evaluateGreenhouseClimate({ ...input, houseName: input.houseName ?? '' }),
})

export const ApiaryPollinatorAction = defineAssessment({
  name: 'ApiaryPollinatorAction',
  description: 'Evaluate Varroa mite drop threshold, organic treatment window, and 48h beekeeper spray notice',
  path: '/api/agronomy/apiary',
  limit: 'agronomy-apiary',
  fields: {
    apiaryName: maybe.string({ maxLength: 120 }),
    hiveCount: need.integer({ min: 0 }),
    naturalMiteDropPerDay: need.number({ min: 0 }),
    monthNumber: need.integer({ min: 1, max: 12 }),
    nearbySprayScheduledWithin48h: need.boolean(),
    // Left out, a planned spray is treated as B1, the class with the strictest rule.
    sprayBeeClass: maybe.oneOf(SPRAY_BEE_CLASSES),
    pollinationFeeEurPerHive: maybe.number({ min: 0 }),
  },
  evaluate: input => evaluateApiaryAndPollinators({ ...input, apiaryName: input.apiaryName ?? '' }),
})

export const ForestryWildfireAction = defineAssessment({
  name: 'ForestryWildfireAction',
  description: 'Evaluate spruce bark-beetle swarming, timber volume (Fm), and wildfire index WBI 1-5',
  path: '/api/agronomy/forestry',
  limit: 'agronomy-forestry',
  fields: {
    parcelName: maybe.string({ maxLength: 120 }),
    hectares: need.number({ min: 0.0001 }),
    dominantSpecies: need.oneOf(FOREST_SPECIES),
    airTempMaxC: need.number({ min: -50, max: 60 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    daysSinceRain: need.number({ min: 0 }),
    // Without the stand's own figures there is no volume or value.
    standingVolumeFmPerHa: maybe.number({ min: 0 }),
    timberPriceEurPerFm: maybe.number({ min: 0 }),
    // Without it a warm day in spruce counts as swarming.
    accumulatedThermalSumAbove8C: maybe.number({ min: 0 }),
  },
  evaluate: input => evaluateForestryAndWildfire({ ...input, parcelName: input.parcelName ?? '' }),
})

export const ViticultureAction = defineAssessment({
  name: 'ViticultureAction',
  description: 'Evaluate grape Oechsle Praedikat readiness and Peronospora downy mildew infection risk',
  path: '/api/agronomy/viticulture',
  limit: 'agronomy-viticulture',
  fields: {
    vineyardName: maybe.string({ maxLength: 120 }),
    grapeVariety: maybe.string({ maxLength: 80 }),
    mustWeightOechsle: need.number({ min: 0, max: 400 }),
    titratableAcidityGL: need.number({ min: 0.1, max: 50 }),
    rainfall24hMm: need.number({ min: 0 }),
    nightMinTempC: need.number({ min: -50, max: 60 }),
    leafWetnessHours: need.number({ min: 0 }),
  },
  evaluate: input => evaluateViticultureStatus({ ...input, vineyardName: input.vineyardName ?? '', grapeVariety: input.grapeVariety ?? '' }),
})

export const HopsTrellisAction = defineAssessment({
  name: 'HopsTrellisAction',
  description: 'Evaluate hop-garden trellis wind-load safety, Pseudoperonospora humuli mildew, and drift buffer',
  path: '/api/agronomy/hops-trellis',
  limit: 'agronomy-hops-trellis',
  fields: {
    trellisHeightM: need.number({ min: 0.1, max: 20 }),
    canopyWetFromRain: need.boolean(),
    forecastGustKmh: need.number({ min: 0, max: 400 }),
    anchorCableAgeYears: need.number({ min: 0 }),
    meanTempC: need.number({ min: -40, max: 60 }),
    leafWetnessHours24h: need.number({ min: 0, max: 24 }),
    sprayerWindSpeedMs: need.number({ min: 0 }),
    distanceToWaterOrDwellingM: need.number({ min: 0 }),
  },
  evaluate: evaluateHopsTrellis,
})

export const SugarBeetClampAction = defineAssessment({
  name: 'SugarBeetClampAction',
  description: 'Evaluate Ruebenmiete beet clamp respiration loss, fleece frost trigger, Cercospora, and truckloads',
  path: '/api/agronomy/sugar-beet',
  limit: 'agronomy-sugar-beet',
  fields: {
    grossBeetTonnes: need.number({ min: 0 }),
    dirtTarePct: need.number({ min: 0, max: 99.9 }),
    sugarContentPct: need.number({ min: 0, max: 30 }),
    clampCoreTempC: need.number({ min: -40, max: 90 }),
    forecastMinAirTempC: need.number({ min: -60, max: 60 }),
    daysInClamp: need.number({ min: 0 }),
    fleeceCoverDeployed: need.boolean(),
    cercosporaInfectedLeavesPct: need.number({ min: 0, max: 100 }),
    truckPayloadTonnes: need.number({ min: 0.1 }),
  },
  evaluate: evaluateSugarBeetClamp,
})

export const SoftFruitTunnelAction = defineAssessment({
  name: 'SoftFruitTunnelAction',
  description: 'Monitor polytunnel heat sterility, Botrytis cinerea humidity pressure, and picker-crew staffing',
  path: '/api/agronomy/soft-fruit-tunnel',
  limit: 'agronomy-soft-fruit',
  fields: {
    crop: need.oneOf(['strawberry', 'raspberry', 'blueberry']),
    tunnelAreaHectares: need.number({ min: 0.001 }),
    peakDayTempC: need.number({ min: -40, max: 70 }),
    nightRelativeHumidityPct: need.number({ min: 0, max: 100 }),
    nightLeafDewHours: need.number({ min: 0, max: 24 }),
    expectedFlushKgPerHa: need.number({ min: 0 }),
    pickerProductivityKgPerHour: need.number({ min: 0.1 }),
    shiftHours: need.number({ min: 0.1, max: 24 }),
  },
  evaluate: evaluateSoftFruitTunnel,
})

export const PomeFruitStreifAction = defineAssessment({
  name: 'PomeFruitStreifAction',
  description: 'Compute apple/pear Streif Ripeness Index, bitter-pit (Stippe) risk, and Mills Table apple scab warning',
  path: '/api/agronomy/pome-fruit',
  limit: 'agronomy-pome-fruit',
  fields: {
    orchardBlock: maybe.string(),
    cultivar: maybe.string(),
    firmnessKgCm2: need.number({ min: 0.1, max: 50 }),
    solubleSolidsBrix: need.number({ min: 0.1, max: 50 }),
    starchIndex1To10: need.number({ min: 1, max: 10 }),
    fruitPotassiumMg100g: need.number({ min: 0 }),
    fruitMagnesiumMg100g: need.number({ min: 0 }),
    fruitCalciumMg100g: need.number({ min: 0.01 }),
    leafWetnessHours: need.number({ min: 0 }),
    meanWetTempC: need.number({ min: -40, max: 60 }),
  },
  evaluate: ({ orchardBlock = '', cultivar = '', ...input }) => evaluatePomeFruitStreif({ orchardBlock, cultivar, ...input }),
})

export const AsparagusRidgeAction = defineAssessment({
  name: 'AsparagusRidgeAction',
  description: 'Manage asparagus (Spargel) ridge soil temp, black/white foil flips, Stemphylium risk, and Johanni harvest cutoff',
  path: '/api/agronomy/asparagus-ridge',
  limit: 'agronomy-asparagus-ridge',
  fields: {
    parcelName: maybe.string(),
    ridgeCoreTempC: need.number({ min: -40, max: 70 }),
    currentFoilSide: need.oneOf(['black_warming', 'white_cooling', 'none']),
    leafWetnessHours: need.number({ min: 0 }),
    airTempC: need.number({ min: -60, max: 60 }),
    harvestMonth: need.integer({ min: 1, max: 12 }),
    harvestDay: need.integer({ min: 1, max: 31 }),
    standAgeYears: need.number({ min: 1 }),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateAsparagusRidge({ parcelName, ...input }),
})
