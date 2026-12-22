import { evaluateCopperFungicideCap } from '../../Support/agronomy/copper-fungicide-cap'
import { evaluateSiloCo2Aeration } from '../../Support/agronomy/silo-co2-aeration'
import { evaluateSprayerWashpadPhytobac } from '../../Support/agronomy/sprayer-washpad-phytobac'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const CopperFungicideCapAction = defineAssessment({
  name: 'CopperFungicideCapAction',
  description: 'Track metallic copper fungicide applications against EU Reg. 2018/1981 7-year and organic annual caps',
  path: '/api/agronomy/copper-cap',
  limit: 'agronomy-copper-cap',
  fields: {
    parcelName: maybe.string(),
    crop: need.oneOf(['vineyard', 'orchard', 'hops', 'potato']),
    scheme: need.oneOf(['eu_standard', 'eu_organic', 'bioland_demeter']),
    priorSixYearsAppliedKgCuHa: need.number({ min: 0 }),
    currentYearAppliedKgCuHa: need.number({ min: 0 }),
    plannedNextPassKgCuHa: need.number({ min: 0 }),
    topsoilCopperMgPerKg: need.number({ min: 0 }),
    // Two letters, such as DE. Left out, the stricter German limit applies.
    country: maybe.string({ maxLength: 2 }),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateCopperFungicideCap({ parcelName, ...input }),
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

export const SprayerWashpadAction = defineAssessment({
  name: 'SprayerWashpadAction',
  description: 'Size Phytobac/biobed substrate and verify German WHG zero-discharge sprayer wash-pad compliance',
  path: '/api/agronomy/washpad',
  limit: 'agronomy-washpad',
  fields: {
    facilityName: maybe.string(),
    annualRinsateLiters: need.number({ min: 0 }),
    substrateVolumeM3: need.number({ min: 0.01 }),
    substrateMoisturePct: need.number({ min: 0, max: 100 }),
    hasRainRoofCover: need.boolean(),
    stormDrainIsolated: need.boolean(),
    inFieldTripleRinsePerformed: need.boolean(),
  },
  evaluate: ({ facilityName = '', ...input }) => evaluateSprayerWashpadPhytobac({ facilityName, ...input }),
})

export default CopperFungicideCapAction
