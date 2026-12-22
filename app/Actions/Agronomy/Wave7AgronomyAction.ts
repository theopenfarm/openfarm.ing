import { DISEASE_MODEL_CROPS, evaluateCropDiseaseRisk } from '../../Support/agronomy/disease-models'
import { computeSoilWaterBalance, WATER_BALANCE_CROPS } from '../../Support/agronomy/evapotranspiration'
import { ECO_SCHEME_YEARS, estimateGapEcoSchemeSubsidies } from '../../Support/agronomy/gap-subsidy'
import { computeFieldGrossMargin } from '../../Support/agronomy/gross-margin'
import { defineAssessment, maybe, need } from '../../Support/assessment'

const amount = () => need.number({ min: 0 })
const hectares = () => maybe.number({ min: 0 })

export const GrossMarginAction = defineAssessment({
  name: 'GrossMarginAction',
  description: 'Compare conventional blanket vs. Open Farming spot-targeted gross margin (Deckungsbeitrag EUR/ha)',
  path: '/api/agronomy/gross-margin',
  limit: 'agronomy-gross-margin',
  fields: {
    crop: need.string({ maxLength: 80 }),
    hectares: need.number({ min: 0.01 }),
    expectedYieldTonnesHa: amount(),
    marketPriceEurPerTonne: amount(),
    seedCostEurHa: amount(),
    blanketFertiliserEurHa: amount(),
    blanketPlantProtectionEurHa: amount(),
    blanketMachineryFuelEurHa: amount(),
    // These three make the gain. Assuming them would be assuming the result.
    targetedAreaShare: need.number({ min: 0, max: 1 }),
    droneServiceCostEurHa: amount(),
    expectedYieldUpliftPercent: need.number({ min: -100, max: 100 }),
  },
  evaluate: computeFieldGrossMargin,
})

export const GapSubsidyAction = defineAssessment({
  name: 'GapSubsidyAction',
  description: 'Estimate annual EU CAP / German GAP Oeko-Regelungen eco-scheme payments for one application year',
  path: '/api/agronomy/gap-subsidy',
  limit: 'agronomy-gap-subsidy',
  fields: {
    farmName: maybe.string(),
    applicationYear: need.oneOf(ECO_SCHEME_YEARS),
    arableHectares: need.number({ min: 0 }),
    // A measure that is not named is not paid, so leaving one out only lowers the estimate.
    nonProductiveStripHectares: hectares(),
    diverseCropRotationEligible: maybe.boolean(),
    extensiveGrasslandHectares: hectares(),
    chemicalFreeArableHectares: hectares(),
    chemicalFreeFodderHectares: hectares(),
    agroforestryHectares: hectares(),
  },
  evaluate: input => estimateGapEcoSchemeSubsidies({ ...input, farmName: input.farmName ?? '' }),
})

export const DiseaseRiskAction = defineAssessment({
  name: 'DiseaseRiskAction',
  description: 'Evaluate weather-driven Septoria, Fusarium, Phytophthora, and Rapsglanzkaefer pressure',
  path: '/api/agronomy/disease-risk',
  limit: 'agronomy-disease-risk',
  fields: {
    crop: need.oneOf(DISEASE_MODEL_CROPS),
    bbchStage: need.integer({ min: 0, max: 99 }),
    avgTempC: need.number({ min: -40, max: 60 }),
    relativeHumidityPercent: need.number({ min: 0, max: 100 }),
    rainfall48hMm: need.number({ min: 0 }),
    leafWetnessHours48h: need.number({ min: 0, max: 48 }),
  },
  evaluate: evaluateCropDiseaseRisk,
})

export const WaterBalanceAction = defineAssessment({
  name: 'WaterBalanceAction',
  description: 'Compute FAO-56 Hargreaves ET0 and soil nFK deficit irrigation schedule',
  path: '/api/agronomy/water-balance',
  limit: 'agronomy-water-balance',
  fields: {
    crop: need.oneOf(WATER_BALANCE_CROPS),
    bbchStage: need.integer({ min: 0, max: 99 }),
    tMinC: need.number({ min: -40, max: 60 }),
    tMaxC: need.number({ min: -40, max: 60 }),
    // The day and place give the sun's strength. Left out, the engine takes the midsummer maximum and says so.
    dateIso: maybe.timestamp(),
    latitude: maybe.number({ min: -90, max: 90 }),
    extraterrestrialRadiationMmDay: maybe.number({ min: 0.1, max: 20 }),
    effectiveRainfallMm7d: need.number({ min: 0 }),
    soilAvailableWaterCapacityMm: need.number({ min: 1, max: 1000 }),
    currentSoilWaterPercentNfk: need.number({ min: 0, max: 100 }),
  },
  evaluate: computeSoilWaterBalance,
})

export default GrossMarginAction
