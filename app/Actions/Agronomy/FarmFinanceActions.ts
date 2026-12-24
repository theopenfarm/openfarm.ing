import { evaluateBiodiversityHedgerow, PRUNING_SCOPES } from '../../Support/agronomy/biodiversity-hedgerow'
import { evaluateCrcfMrv } from '../../Support/agronomy/crcf-mrv'
import { evaluateCsaFarmBox } from '../../Support/agronomy/csa-farmbox'
import { evaluateDecarbonizationScope3 } from '../../Support/agronomy/decarbonization-scope3'
import { evaluateFarmSuccessionDscr } from '../../Support/agronomy/farm-succession-dscr'
import { evaluateFarmVending } from '../../Support/agronomy/farm-vending'
import { ECO_SCHEME_YEARS, estimateGapEcoSchemeSubsidies } from '../../Support/agronomy/gap-subsidy'
import { evaluateGrainHedging } from '../../Support/agronomy/grain-hedging'
import { computeFieldGrossMargin } from '../../Support/agronomy/gross-margin'
import { evaluateLandValuation } from '../../Support/agronomy/land-valuation'
import { evaluateParametricInsurance } from '../../Support/agronomy/parametric-insurance'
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

export const ParametricInsuranceAction = defineAssessment({
  name: 'ParametricInsuranceAction',
  description: 'Monitor seasonal rainfall deficit and flowering heat-days for parametric weather-index payouts',
  path: '/api/agronomy/parametric-insurance',
  limit: 'agronomy-parametric-insurance',
  // A trigger certificate is only ever written for the policy and weather it is given.
  fields: {
    policyNumber: need.string({ maxLength: 64 }),
    insuredHectares: need.number({ min: 0.0001 }),
    sumInsuredEurPerHa: need.number({ min: 0.01 }),
    seasonalRainMm: need.number({ min: 0 }),
    baseline30YrRainMm: need.number({ min: 0.1 }),
    floweringHeatDaysAbove32C: need.integer({ min: 0 }),
  },
  evaluate: evaluateParametricInsurance,
})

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

export const FarmVendingAction = defineAssessment({
  name: 'FarmVendingAction',
  description: 'Audit unstaffed Regiomat/Milchtankstelle vending cold-lock (> 7 C), JuSchG age-gate, and restock alerts',
  path: '/api/agronomy/farm-vending',
  limit: 'agronomy-farm-vending',
  fields: {
    chillerTempC: need.number({ min: -60, max: 80 }),
    slots: need.array(need.object({
      sku: need.string({ maxLength: 100 }),
      category: need.oneOf(['raw_milk_dairy', 'meat_sausage', 'eggs_produce', 'alcohol_wine_cider']),
      stockRemaining: need.integer({ min: 0 }),
      restockThreshold: need.integer({ min: 0 }),
      ageGateEnabled: need.boolean(),
    }), { minItems: 1, maxItems: 500 }),
    expectedCashEur: need.number({ min: 0 }),
    countedCashEur: need.number({ min: 0 }),
  },
  evaluate: evaluateFarmVending,
})

export const CrcfMrvAction = defineAssessment({
  name: 'CrcfMrvAction',
  description: 'Audit carbon-farming project against EU CRCF (Reg. 2024/3012) QU.A.L.ITY criteria and reversal buffer',
  path: '/api/agronomy/crcf-mrv',
  limit: 'agronomy-crcf-mrv',
  fields: {
    practiceType: need.oneOf(['soil_carbon_farming', 'agroforestry_paludiculture', 'biochar_permanent']),
    grossRemovedTonnesCo2e: need.number({ min: 0 }),
    baselineVerifiedByLabOrModel: need.boolean(),
    additionalityProven: need.boolean(),
    monitoringCommitmentYears: need.number({ min: 0 }),
    coBenefitBiodiversityPositive: need.boolean(),
    tillageReversalEventDetected: need.boolean(),
    // Biochar passes the storage criterion only with a yes.
    centuriesOfStorageDemonstrated: maybe.boolean(),
  },
  evaluate: evaluateCrcfMrv,
})

export const BiodiversityHedgerowAction = defineAssessment({
  name: 'BiodiversityHedgerowAction',
  description: 'Enforce German BNatSchG §39 hedgerow pruning ban, GAPKondV §19 hedge removal ban, CAP OZ 1a share, and pollinator corridor connectivity',
  path: '/api/agronomy/biodiversity',
  limit: 'agronomy-biodiversity',
  fields: {
    arableHectares: need.number({ min: 0.001 }),
    nonProductiveFlowerStripAndHedgeHa: need.number({ min: 0 }),
    maxDistanceBetweenHabitatsM: need.number({ min: 0 }),
    plannedPruningMonth: need.integer({ min: 1, max: 12 }),
    pruningScope: need.oneOf(PRUNING_SCOPES),
    // Left out, the holding counts as one that receives CAP payments.
    capPaymentRecipient: maybe.boolean(),
  },
  evaluate: evaluateBiodiversityHedgerow,
})

export const FarmSuccessionDscrAction = defineAssessment({
  name: 'FarmSuccessionDscrAction',
  description: 'Run Hofübergabe generational handover DSCR stress test (-20% EBITDA / +200 bps) and Altenteil check',
  path: '/api/agronomy/succession-dscr',
  limit: 'agronomy-succession-dscr',
  fields: {
    annualEbitdaEur: need.number(),
    annualDebtPrincipalEur: need.number({ min: 0 }),
    totalDebtBalanceEur: need.number({ min: 0 }),
    currentInterestRatePct: need.number({ min: 0, max: 100 }),
    annualAltenteilAnnuityEur: need.number({ min: 0 }),
    annualFamilyLivingDrawEur: need.number({ min: 0 }),
  },
  evaluate: evaluateFarmSuccessionDscr,
})
