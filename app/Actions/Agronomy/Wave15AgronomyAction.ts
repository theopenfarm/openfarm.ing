import { evaluateCsaFarmBox } from '../../Support/agronomy/csa-farmbox'
import { evaluateHopsTrellis } from '../../Support/agronomy/hops-trellis'
import { evaluateLandValuation } from '../../Support/agronomy/land-valuation'
import { evaluateRainwaterHarvest } from '../../Support/agronomy/rainwater-harvest'
import { evaluateSugarBeetClamp } from '../../Support/agronomy/sugar-beet-clamp'
import { defineAssessment, need } from '../../Support/assessment'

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

export const CsaFarmBoxAction = defineAssessment({
  name: 'CsaFarmBoxAction',
  description: 'Balance SoLaWi/CSA farm-box subscriber allocations, cold-pack thermal autonomy, and box unit margin',
  path: '/api/agronomy/csa-farmbox',
  limit: 'agronomy-csa-farmbox',
  fields: {
    smallBoxSubscribers: need.integer({ min: 0 }),
    familyBoxSubscribers: need.integer({ min: 0 }),
    smallBoxWeightKg: need.number({ min: 0.01 }),
    familyBoxWeightKg: need.number({ min: 0.01 }),
    availableHarvestKg: need.number({ min: 0 }),
    smallBoxPriceEur: need.number({ min: 0 }),
    familyBoxPriceEur: need.number({ min: 0 }),
    packagingAndDeliveryCostPerBoxEur: need.number({ min: 0 }),
    routeDurationHours: need.number({ min: 0 }),
    coldPackAutonomyHours: need.number({ min: 0 }),
  },
  evaluate: evaluateCsaFarmBox,
})

export const LandValuationAction = defineAssessment({
  name: 'LandValuationAction',
  description: 'Compute German Bodenpunkte agricultural land valuation, Pachtobergrenze rent cap, and cap yield',
  path: '/api/agronomy/land-valuation',
  limit: 'agronomy-land-valuation',
  fields: {
    hectares: need.number({ min: 0.001 }),
    bodenpunkte: need.number({ min: 1, max: 100 }),
    regionalBodenrichtwertEurPerM2: need.number({ min: 0.001 }),
    hasIrrigationRight: need.boolean(),
    hasAgriPvOrWindPotential: need.boolean(),
    expectedNetContributionMarginEurPerHa: need.number(),
    askingRentEurPerHa: need.number({ min: 0 }),
  },
  evaluate: evaluateLandValuation,
})

export default HopsTrellisAction
