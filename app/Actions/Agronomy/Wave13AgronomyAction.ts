import { evaluateColdStorageTuber } from '../../Support/agronomy/cold-storage-tuber'
import { evaluateCompostAndBiochar } from '../../Support/agronomy/compost-biochar'
import { evaluateFloodHydrology } from '../../Support/agronomy/flood-hydrology'
import { evaluateIrrigationSalinity } from '../../Support/agronomy/irrigation-salinity'
import { evaluateSeedPassport } from '../../Support/agronomy/seed-passport'
import { evaluateSoilCompaction } from '../../Support/agronomy/soil-compaction'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const SoilCompactionAction = defineAssessment({
  name: 'SoilCompactionAction',
  description: 'Evaluate Terranimo-style topsoil contact pressure and 35 cm subsoil compaction risk',
  path: '/api/agronomy/soil-compaction',
  limit: 'agronomy-soil-compaction',
  fields: {
    wheelLoadKn: need.number({ min: 0.1, max: 500 }),
    tirePressureBar: need.number({ min: 0.1, max: 10 }),
    tireWidthMm: need.number({ min: 50, max: 3000 }),
    soilTexture: need.oneOf(['sand', 'loam', 'silt', 'clay']),
    soilMoisturePctFieldCapacity: need.number({ min: 1, max: 200 }),
    passesCount: need.integer({ min: 1, max: 100 }),
  },
  evaluate: evaluateSoilCompaction,
})

export const CompostBiocharAction = defineAssessment({
  name: 'CompostBiocharAction',
  description: 'Verify German BioAbfV compost hygienization and EBC/Puro biochar carbon removal',
  path: '/api/agronomy/compost-biochar',
  limit: 'agronomy-compost-biochar',
  fields: {
    carbonPct: need.number({ min: 0.1, max: 100 }),
    nitrogenPct: need.number({ min: 0.01, max: 100 }),
    moisturePct: need.number({ min: 0, max: 100 }),
    peakCoreTempC: need.number({ min: -40, max: 120 }),
    daysAbove55C: need.number({ min: 0 }),
    daysAbove60C: maybe.number({ min: 0 }),
    daysAbove65C: need.number({ min: 0 }),
    // Only for a biochar claim; without both lab values no durable carbon is credited.
    biocharDryTonnes: maybe.number({ min: 0 }),
    biocharOrganicCarbonPct: maybe.number({ min: 0, max: 100 }),
    biocharHToCorgMolarRatio: maybe.number({ min: 0.001, max: 5 }),
  },
  evaluate: evaluateCompostAndBiochar,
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

export const SeedPassportAction = defineAssessment({
  name: 'SeedPassportAction',
  description: 'Validate EU Reg. 2016/2031 Plant Passport (Part A-D), Nachbau rules, and Pure Live Seed rate',
  path: '/api/agronomy/seed-passport',
  limit: 'agronomy-seed-passport',
  fields: {
    botanicalName: need.string(),
    memberStateRegistration: need.string(),
    traceabilityLotCode: need.string(),
    originCountryIso2: need.string(),
    seedCategory: need.oneOf(['z_saatgut', 'basis_saatgut', 'nachbau_farm_saved']),
    germinationPct: need.number({ min: 0.1, max: 100 }),
    purityPct: need.number({ min: 0.1, max: 100 }),
    nominalTkwGrams: need.number({ min: 0.01 }),
    measuredTkwGrams: need.number({ min: 0.01 }),
    targetPlantsPerM2: need.number({ min: 0.1 }),
    // An empty list says the inspection found nothing; leaving it out says nobody looked.
    quarantinePestFlags: need.array(need.string()),
    stvNachbauDeclared: maybe.boolean(),
  },
  evaluate: evaluateSeedPassport,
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

export default SoilCompactionAction
