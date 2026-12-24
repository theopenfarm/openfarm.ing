import { evaluateDrainageNitrate } from '../../Support/agronomy/drainage-nitrate'
import { evaluateFertigationMix, FERTIGATION_SALTS } from '../../Support/agronomy/fertigation'
import { evaluateManureSeparator } from '../../Support/agronomy/manure-separator'
import { computeNutrientBalance } from '../../Support/agronomy/nutrient-balance'
import { evaluateSlurrySpreadingGate, SLURRY_APPLICATION_METHODS, SLURRY_CROPS, SLURRY_LAND_COVERS } from '../../Support/agronomy/slurry-spreading'
import { evaluateSlurryStorageCapacity } from '../../Support/agronomy/slurry-storage-capacity'
import { evaluateTileDrainageMaintenance } from '../../Support/agronomy/tile-drainage-maintenance'
import { defineAssessment, maybe, need } from '../../Support/assessment'

const seasonYear = () => need.integer({ min: 1990, max: 2100 })

const kilograms = () => need.number({ min: 0 })

export const NutrientBalanceAction = defineAssessment({
  name: 'NutrientBalanceAction',
  description: 'Compute the farm-gate nitrogen and phosphate balance and check the 170 kg organic N ceiling',
  path: '/api/agronomy/nutrient-balance',
  limit: 'agronomy-nutrient',
  fields: {
    farmName: maybe.string(),
    seasonYear: seasonYear(),
    arableHectares: need.number({ min: 0.01 }),
    mineralNitrogenKg: kilograms(),
    organicManureNitrogenKg: kilograms(),
    // Leaving fixation out would lower the surplus, so it is asked for: 0 without legumes.
    legumeFixationNitrogenKg: kilograms(),
    harvestNitrogenOfftakeKg: kilograms(),
    mineralP2o5Kg: kilograms(),
    organicP2o5Kg: kilograms(),
    harvestP2o5OfftakeKg: kilograms(),
    priorTwoYearsNitrogenBalanceKgHa: maybe.array(need.number(), { maxItems: 2 }),
  },
  evaluate: input => computeNutrientBalance({ ...input, farmName: input.farmName ?? '' }),
})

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

export const DrainageNitrateAction = defineAssessment({
  name: 'DrainageNitrateAction',
  description: 'Evaluate tile-drainage nitrate against EU 50 mg/L directive and controlled-weir retention',
  path: '/api/agronomy/drainage-nitrate',
  limit: 'agronomy-drainage-nitrate',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    drainageNitrateMgPerL: need.number({ min: 0 }),
    autumnResidualNminKgHa: need.number({ min: 0 }),
    soilMoistureDeficitMm: need.number(),
    catchCropEstablished: need.boolean(),
    controlledWeirInstalled: need.boolean(),
  },
  evaluate: input => evaluateDrainageNitrate({ ...input, fieldName: input.fieldName ?? '' }),
})

export const FertigationAction = defineAssessment({
  name: 'FertigationAction',
  description: 'Verify drip fertigation EC/pH and enforce Tank A/B calcium-phosphate/sulfate separation',
  path: '/api/agronomy/fertigation',
  limit: 'agronomy-fertigation',
  fields: {
    targetEcMsCm: need.number({ min: 0 }),
    sourceWaterEcMsCm: need.number({ min: 0 }),
    dripLinePh: need.number({ min: 0, max: 14 }),
    singleStockTankMode: need.boolean(),
    salts: need.array(need.oneOf(FERTIGATION_SALTS), { minItems: 1 }),
  },
  evaluate: evaluateFertigationMix,
})

export const ManureSeparatorAction = defineAssessment({
  name: 'ManureSeparatorAction',
  description: 'Partition raw slurry/digestate into exportable P-rich solid cake and N-rich liquid fraction',
  path: '/api/agronomy/manure-separator',
  limit: 'agronomy-manure-separator',
  fields: {
    rawSlurryM3: need.number({ min: 0.01 }),
    rawDryMatterPct: need.number({ min: 0.5, max: 25 }),
    rawTotalNKgPerM3: need.number({ min: 0 }),
    rawP2o5KgPerM3: need.number({ min: 0 }),
    separatorType: need.oneOf(['screw_press', 'decanter_centrifuge']),
    holdingPhosphorusSurplusKgP2o5: need.number({ min: 0 }),
  },
  evaluate: evaluateManureSeparator,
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
