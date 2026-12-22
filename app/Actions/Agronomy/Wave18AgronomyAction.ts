import { evaluateGrainBakingQuality } from '../../Support/agronomy/grain-baking-quality'
import { evaluatePomeFruitStreif } from '../../Support/agronomy/pome-fruit-streif'
import { evaluateSeedPotatoVirus } from '../../Support/agronomy/seed-potato-virus'
import { evaluateSoilSensorCalibration } from '../../Support/agronomy/soil-sensor-cal'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const SoilSensorCalAction = defineAssessment({
  name: 'SoilSensorCalAction',
  description: 'Calibrate TDR/capacitance soil-moisture probes via Topp dielectric equation, detect faults, and compute PAW%',
  path: '/api/agronomy/soil-sensor-cal',
  limit: 'agronomy-soil-sensor-cal',
  fields: {
    probeId: maybe.string(),
    dielectricPermittivity: need.number(),
    soilTempC: need.number({ min: -60, max: 80 }),
    bulkEcDsM: need.number({ min: 0 }),
    texture: need.oneOf(['sand', 'silt', 'loam', 'clay']),
    consecutiveIdenticalReadings: need.integer({ min: 1 }),
  },
  evaluate: ({ probeId = '', ...input }) => evaluateSoilSensorCalibration({ probeId, ...input }),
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

export const SeedPotatoVirusAction = defineAssessment({
  name: 'SeedPotatoVirusAction',
  description: 'Evaluate Myzus persicae aphid vector pressure, PVY isolation distance, and SaatkartoffelV haulm-kill trigger',
  path: '/api/agronomy/seed-potato',
  limit: 'agronomy-seed-potato',
  fields: {
    parcelName: maybe.string(),
    category: need.oneOf(['S', 'SE', 'E', 'A']),
    myzusPersicaePerYellowTrap: need.number({ min: 0 }),
    cumulativeVectorIndex: need.number({ min: 0 }),
    isolationDistanceToWareMeters: need.number({ min: 0 }),
    daysUntilHaulmKillDeadline: need.number(),
    roguingCompleted: need.boolean(),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateSeedPotatoVirus({ parcelName, ...input }),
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

export default SoilSensorCalAction
