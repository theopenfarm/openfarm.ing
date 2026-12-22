import { evaluateBiodiversityHedgerow, PRUNING_SCOPES } from '../../Support/agronomy/biodiversity-hedgerow'
import { evaluateFarmSuccessionDscr } from '../../Support/agronomy/farm-succession-dscr'
import { evaluateGypsumLime } from '../../Support/agronomy/gypsum-lime'
import { evaluateManureSeparator } from '../../Support/agronomy/manure-separator'
import { evaluateSoftFruitTunnel } from '../../Support/agronomy/soft-fruit-tunnel'
import { defineAssessment, maybe, need } from '../../Support/assessment'

export const GypsumLimeAction = defineAssessment({
  name: 'GypsumLimeAction',
  description: 'Prescribe variable-rate agricultural gypsum (CaSO4), dolomite, or burnt lime for subsoil acidity/sodicity',
  path: '/api/agronomy/gypsum-lime',
  limit: 'agronomy-gypsum-lime',
  fields: {
    soilTexture: need.oneOf(['sand', 'loam', 'clay']),
    subsoilPh: need.number({ min: 0.1, max: 14 }),
    exchangeableSodiumPct: need.number({ min: 0, max: 100 }),
    caToMgRatio: need.number({ min: 0.01 }),
    cecMeqPer100g: need.number({ min: 0.01 }),
  },
  evaluate: evaluateGypsumLime,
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

export default GypsumLimeAction
