import { evaluateColdChainReefer } from '../../Support/agronomy/cold-chain-reefer'
import { evaluateCoverCropBiology } from '../../Support/agronomy/cover-crop-biology'
import { evaluateDecarbonizationScope3 } from '../../Support/agronomy/decarbonization-scope3'
import { evaluateGrainHedging } from '../../Support/agronomy/grain-hedging'
import { evaluateMycotoxinGuard } from '../../Support/agronomy/mycotoxin-guard'
import { evaluateWeedThreshold } from '../../Support/agronomy/weed-threshold'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const DecarbonizationScope3Action = defineAssessment({
  name: 'DecarbonizationScope3Action',
  description: 'Compute GHG Protocol Scope 1/2/3 farm-gate carbon intensity and HVO100/electric tractor savings',
  path: '/api/agronomy/decarbonization-scope3',
  limit: 'agronomy-decarb-scope3',
  fields: {
    commodity: need.oneOf(['wheat_tonnes', 'fpcm_milk_tonnes', 'rapeseed_tonnes']),
    annualOutputTonnes: need.number({ min: 0.001 }),
    dieselLitersPerYear: need.number({ min: 0 }),
    hvo100SharePct: need.number({ min: 0, max: 100 }),
    electricTractorKwhPerYear: need.number({ min: 0 }),
    gridEmissionFactorGCo2PerKwh: need.number({ min: 0 }),
    syntheticNitrogenKgPerYear: need.number({ min: 0 }),
    entericMethaneTonnesCo2e: need.number({ min: 0 }),
    purchasedFeedScope3TonnesCo2e: need.number({ min: 0 }),
    processorBonusEurPerTonne: need.number({ min: 0 }),
  },
  evaluate: evaluateDecarbonizationScope3,
})

export const ColdChainReeferAction = defineAssessment({
  name: 'ColdChainReeferAction',
  description: 'Evaluate EN 12830 reefer cold-chain excursions, Arrhenius Mean Kinetic Temperature, and HACCP quarantine',
  path: '/api/agronomy/cold-chain',
  limit: 'agronomy-cold-chain',
  fields: {
    product: need.oneOf(['raw_milk', 'fresh_meat', 'frozen_produce', 'soft_fruit_asparagus']),
    tempSamplesC: need.array(need.number(), { minItems: 1, maxItems: 10_000 }),
    sampleIntervalMinutes: need.number({ min: 0.01 }),
  },
  evaluate: evaluateColdChainReefer,
})

export const MycotoxinGuardAction = defineAssessment({
  name: 'MycotoxinGuardAction',
  description: 'Audit grain DON/ZEA/OTA and ergot sclerotia against EU Reg. 2023/915 and pre-harvest Fusarium risk',
  path: '/api/agronomy/mycotoxin',
  limit: 'agronomy-mycotoxin',
  fields: {
    commodity: need.oneOf(['milling_wheat', 'durum_wheat', 'oats', 'durum_oats', 'maize', 'rye']),
    precedingCropIsMaize: need.boolean(),
    noTillResidueOnSurface: need.boolean(),
    floweringRainfallMm: need.number({ min: 0 }),
    // Without a lab value the engine holds the lot instead of clearing it.
    measuredDonUgPerKg: maybe.number({ min: 0 }),
    measuredZeaUgPerKg: maybe.number({ min: 0 }),
    measuredOtaUgPerKg: maybe.number({ min: 0 }),
    ergotSclerotiaGramsPerKg: maybe.number({ min: 0 }),
  },
  evaluate: evaluateMycotoxinGuard,
})

export const WeedThresholdAction = defineAssessment({
  name: 'WeedThresholdAction',
  description: 'Compute Cousens hyperbolic IPM weed-damage threshold and mechanical vs. spot-spray strategy',
  path: '/api/agronomy/weed-threshold',
  limit: 'agronomy-weed-threshold',
  fields: {
    species: need.oneOf(['blackgrass_alopecurus', 'cleavers_galium', 'chamomile', 'wild_oat']),
    weedDensityPlantsPerM2: need.number({ min: 0 }),
    cropYieldPotentialTonnesPerHa: need.number({ min: 0 }),
    grainPriceEurPerTonne: need.number({ min: 0 }),
    cropBbchStage: need.number({ min: 0, max: 99 }),
    herbicideResistanceSuspected: need.boolean(),
    broadcastCostEurPerHa: need.number({ min: 0 }),
    mechanicalHoeCostEurPerHa: need.number({ min: 0 }),
    spotSprayCoveragePct: need.number({ min: 0, max: 100 }),
  },
  evaluate: evaluateWeedThreshold,
})

export const CoverCropBiologyAction = defineAssessment({
  name: 'CoverCropBiologyAction',
  description: 'Estimate cover-crop biological N-fixation, nitrate catch uptake, EU GAEC 6 compliance, and soil biology',
  path: '/api/agronomy/cover-crop',
  limit: 'agronomy-cover-crop',
  fields: {
    legumeSharePct: need.number({ min: 0, max: 100 }),
    biomassDryMatterTonnesPerHa: need.number({ min: 0 }),
    sowingDateIso: need.timestamp(),
    terminationDateIso: need.timestamp(),
    winterMinTempC: need.number({ min: -60, max: 40 }),
    frostSensitiveMix: need.boolean(),
    earthwormsPerM2: need.number({ min: 0 }),
    soilOrganicMatterPct: need.number({ min: 0, max: 100 }),
  },
  evaluate: evaluateCoverCropBiology,
})

export const GrainHedgingAction = defineAssessment({
  name: 'GrainHedgingAction',
  description: 'Evaluate MATIF/Euronext forward-contract margin, pre-harvest washout risk, and liquidity buffer',
  path: '/api/agronomy/grain-hedging',
  limit: 'agronomy-grain-hedging',
  fields: {
    commodity: need.oneOf(['milling_wheat', 'rapeseed', 'feed_barley', 'corn']),
    expectedHarvestTonnes: need.number({ min: 0.001 }),
    alreadyForwardSoldTonnes: need.number({ min: 0 }),
    proposedNewSaleTonnes: need.number({ min: 0 }),
    matifFuturesEurPerTonne: need.number({ min: 0 }),
    regionalBasisEurPerTonne: need.number(),
    breakEvenCostEurPerTonne: need.number({ min: 0 }),
    isPreHarvest: need.boolean(),
    initialMarginPct: need.number({ min: 0, max: 100 }),
  },
  evaluate: evaluateGrainHedging,
})

export default DecarbonizationScope3Action
