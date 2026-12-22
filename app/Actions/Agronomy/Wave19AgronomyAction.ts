import { evaluateAsparagusRidge } from '../../Support/agronomy/asparagus-ridge'
import { BEE_HAZARD_CLASSES, evaluateBeeProtectionB1B4, PYRETHROID_MIX_NOTES } from '../../Support/agronomy/bee-protection-b1b4'
import { evaluateOilseedRapeAutumn } from '../../Support/agronomy/oilseed-rape-autumn'
import { evaluateSlurryStorageCapacity } from '../../Support/agronomy/slurry-storage-capacity'
import { evaluateThermalInversionSpray } from '../../Support/agronomy/thermal-inversion-spray'
import { evaluateTileDrainageMaintenance } from '../../Support/agronomy/tile-drainage-maintenance'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const ThermalInversionSprayAction = defineAssessment({
  name: 'ThermalInversionSprayAction',
  description: 'Detect nocturnal/dawn radiation temperature inversions (T_10m - T_2m) and wet-bulb Delta-T spray drift lockouts',
  path: '/api/agronomy/thermal-inversion',
  limit: 'agronomy-thermal-inversion',
  fields: {
    parcelName: maybe.string(),
    tempAt2mC: need.number({ min: -60, max: 60 }),
    tempAt10mC: need.number({ min: -60, max: 60 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    windSpeedMs: need.number({ min: 0, max: 100 }),
    dropletSpectrum: need.oneOf(['fine', 'medium', 'coarse', 'ultra_coarse']),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateThermalInversionSpray({ parcelName, ...input }),
})

export const TileDrainageAction = defineAssessment({
  name: 'TileDrainageAction',
  description: 'Audit subsurface tile-drainage iron-ochre clogging risk, lateral flow blockage, and controlled-drainage weir advice',
  path: '/api/agronomy/tile-drainage',
  limit: 'agronomy-tile-drainage',
  fields: {
    drainSystemId: maybe.string(),
    ferrousIronMgPerL: need.number({ min: 0 }),
    drainWaterPh: need.number({ min: 0.1, max: 14 }),
    measuredOutletFlowLSec: need.number({ min: 0 }),
    expectedDesignFlowLSec: need.number({ min: 0.001 }),
    yearsSinceLastJetFlush: need.number({ min: 0 }),
    waterTableDepthCm: need.number({ min: 0 }),
    drySpellForecastDays: need.number({ min: 0 }),
  },
  evaluate: ({ drainSystemId = '', ...input }) => evaluateTileDrainageMaintenance({ drainSystemId, ...input }),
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

export const BeeProtectionAction = defineAssessment({
  name: 'BeeProtectionAction',
  description: 'Enforce German Bienenschutzverordnung (B1-B4) pollinator rules and tank-mix ratings (insecticide mixes, pyrethroid + azole by NB6623/NB6612/NB6613)',
  path: '/api/agronomy/bee-protection',
  limit: 'agronomy-bee-protection',
  fields: {
    parcelName: maybe.string(),
    productBeeClass: need.oneOf(BEE_HAZARD_CLASSES),
    cropFlowering: need.boolean(),
    floweringWeedsPresent: need.boolean(),
    aphidHoneydewPresent: need.boolean(),
    applicationHourLocal24: need.number({ min: 0, max: 23.99 }),
    // Without either of these the engine keeps an evening B2 pass closed.
    sunsetHourLocal24: maybe.number({ min: 0, max: 23.99 }),
    isAfterEveningBeeFlight: maybe.boolean(),
    tankMixContainsPyrethroid: need.boolean(),
    tankMixContainsAzoleFungicide: need.boolean(),
    pyrethroidMixNote: maybe.oneOf(PYRETHROID_MIX_NOTES),
    tankMixContainsOtherInsecticide: need.boolean(),
    hiveDistanceM: need.number({ min: 0, max: 100_000, description: 'Metres to the nearest bee hive' }),
    // Without a yes, a hive within 60 m closes a B1 or B2 pass during daily bee flight.
    beekeeperConsent: maybe.boolean(),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateBeeProtectionB1B4({ parcelName, ...input }),
})

export const SlurryStorageCapacityAction = defineAssessment({
  name: 'SlurryStorageCapacityAction',
  description: 'Audit farm slurry and digestate storage capacity against German DueV §12 6-to-9-month reserve and 20 cm freeboard',
  path: '/api/agronomy/slurry-storage',
  limit: 'agronomy-slurry-storage',
  fields: {
    holdingName: maybe.string(),
    monthlySlurryAndWashM3: need.number({ min: 0 }),
    openLagoonSurfaceSqm: need.number({ min: 0 }),
    monthlyRainfallMm: need.number({ min: 0 }),
    totalTankCapacityM3: need.number({ min: 0 }),
    freeboardCm: need.number({ min: 0 }),
    livestockDensityGvPerHa: need.number({ min: 0 }),
    // Left out, the rain on the open surface is counted.
    hasRigidRainRoof: maybe.boolean(),
    isLandlessHolding: need.boolean(),
    tankWallHeightCm: need.number({ min: 100, max: 3000 }),
  },
  evaluate: ({ holdingName = '', ...input }) => evaluateSlurryStorageCapacity({ holdingName, ...input }),
})

export default ThermalInversionSprayAction
