import { defineAssessment, maybe, need } from '../../Support/assessment'
import { evaluateFeedRationAndMethane } from '../../Support/herding/feed-ration'
import { evaluateForageBalance } from '../../Support/herding/forage-balance'
import { planRotationalGrazing } from '../../Support/herding/grazing-planner'
import { evaluateSilageFermentation } from '../../Support/herding/silage-fermentation-quality'

export const GrazingPlanAction = defineAssessment({
  name: 'GrazingPlanAction',
  description: 'Calculate rotational pasture carrying capacity, grazing days, GVE/ha, and DueV 170 kg N compliance',
  path: '/api/herding/grazing-plan',
  limit: 'herding-grazing-plan',
  fields: {
    paddockName: maybe.string({ maxLength: 120 }),
    paddockHectares: need.number({ min: 0.01, max: 100_000 }),
    preGrazingCoverKgDmHa: need.number({ min: 0, max: 20_000 }),
    targetResidualKgDmHa: need.number({ min: 0, max: 20_000 }),
    dailyGrowthKgDmHa: need.number({ min: 0, max: 500 }),
    headCount: need.integer({ min: 1, max: 100_000 }),
    averageLiveweightKg: need.number({ min: 1, max: 2000 }),
    intakePctLiveweight: need.number({ min: 0.5, max: 10 }),
    startDateIso: maybe.timestamp(),
    // The nitrogen limit is an average over the holding's grassland. Without that area the herd counts as staying on this paddock all year.
    holdingGrasslandHectares: maybe.number({ min: 0.01, max: 1_000_000 }),
    annualGrazingDaysOnPaddock: maybe.number({ min: 0, max: 365 }),
  },
  evaluate: input => planRotationalGrazing({ ...input, paddockName: input.paddockName ?? '' }),
})

export const FeedRationAction = defineAssessment({
  name: 'FeedRationAction',
  description: 'Evaluate dairy/beef TMR balance, SARA acidosis risk, and enteric CH4 intensity',
  path: '/api/herding/feed-ration',
  limit: 'herding-feed-ration',
  fields: {
    herdName: maybe.string(),
    cowCount: need.integer({ min: 1 }),
    dailyMilkYieldKgEcmPerCow: need.number({ min: 0 }),
    dryMatterIntakeKgPerCow: need.number({ min: 0 }),
    rationNelMjPerKgDm: need.number({ min: 0 }),
    rationCrudeProteinPct: need.number({ min: 0, max: 100 }),
    rationNdfPct: need.number({ min: 0, max: 100 }),
    methaneInhibitor3NopUsed: maybe.boolean(),
  },
  evaluate: input => evaluateFeedRationAndMethane({
    ...input,
    herdName: input.herdName ?? '',
    methaneInhibitor3NopUsed: input.methaneInhibitor3NopUsed ?? false,
  }),
})

export const ForageBalanceAction = defineAssessment({
  name: 'ForageBalanceAction',
  description: 'Calculate multi-month winter forage dry-matter reserve, days of cover, and feed purchase hedge',
  path: '/api/herding/forage-balance',
  limit: 'herding-forage-balance',
  fields: {
    livestockUnitsGv: need.number({ min: 0.1, max: 100_000 }),
    dmDemandKgPerGvPerDay: need.number({ min: 1, max: 40 }),
    daysUntilSpringTurnout: need.integer({ min: 1, max: 366 }),
    grassSilageTonnesFresh: need.number({ min: 0, max: 1_000_000 }),
    grassSilageDmPct: need.number({ min: 1, max: 100 }),
    maizeSilageTonnesFresh: need.number({ min: 0, max: 1_000_000 }),
    maizeSilageDmPct: need.number({ min: 1, max: 100 }),
    hayTonnesFresh: need.number({ min: 0, max: 1_000_000 }),
    storageLossPct: need.number({ min: 0, max: 50 }),
    marketHayEurPerTonneDm: maybe.number({ min: 0, max: 10_000, description: 'Without it a shortfall is not priced' }),
  },
  evaluate: evaluateForageBalance,
})

export const SilageFermentationAction = defineAssessment({
  name: 'SilageFermentationAction',
  description: 'Audit silage/haylage fermentation pH, butyric acid, NH3-N, Listeria risk, and aerobic clamp stability',
  path: '/api/herding/silage-fermentation',
  limit: 'herding-silage-fermentation',
  fields: {
    clampOrLotId: maybe.string({ maxLength: 80 }),
    forageType: need.oneOf(['grass_silage', 'maize_silage', 'baled_haylage']),
    dryMatterPct: need.number({ min: 1, max: 100 }),
    ph: need.number({ min: 1, max: 14 }),
    nh3NPercentOfTotalN: need.number({ min: 0, max: 100 }),
    butyricAcidGPerKgDm: need.number({ min: 0, max: 1000 }),
    lacticToAceticRatio: need.number({ min: 0, max: 1000 }),
    yeastLog10CfuPerG: need.number({ min: 0, max: 15 }),
    clampFaceTempDeltaC: need.number({ min: -50, max: 100 }),
  },
  evaluate: input => evaluateSilageFermentation({ ...input, clampOrLotId: input.clampOrLotId ?? '' }),
})
