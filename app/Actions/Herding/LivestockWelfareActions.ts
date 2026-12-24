import { defineAssessment, maybe, need } from '../../Support/assessment'
import { evaluateAquaculturePond, POND_SPECIES } from '../../Support/herding/aquaculture-pond'
import { evaluateCalfColostrum } from '../../Support/herding/calf-colostrum'
import { evaluateEquineWelfare } from '../../Support/herding/equine-welfare'
import { evaluateLiverFlukeForecast, LIVER_FLUKE_SPECIES } from '../../Support/herding/liver-fluke-forecast'
import { evaluateLivestockTransport, TRANSPORT_PURPOSES, TRANSPORT_SPECIES } from '../../Support/herding/livestock-transport'
import { evaluateMilkingRobot } from '../../Support/herding/milking-robot'
import { evaluatePoultryWelfare, POULTRY_TYPES } from '../../Support/herding/poultry-welfare'
import { evaluateSmallRuminant } from '../../Support/herding/small-ruminant'
import { evaluateSwineWelfare, PIG_OUTDOOR_ACCESS } from '../../Support/herding/swine-welfare'
import { evaluateLivestockThermalWelfare, HERD_TEMPERAMENTS, LIVESTOCK_SPECIES, SOLAR_LOADS } from '../../Support/herding/thermal-welfare'
import { evaluateTransitionCowDcad } from '../../Support/herding/transition-cow-dcad'
import { evaluateFenceEnergizer } from '../../Support/security/fence-energizer'

export const ThermalWelfareAction = defineAssessment({
  name: 'ThermalWelfareAction',
  description: 'Evaluate livestock Temperature-Humidity Index (THI) heat stress and wind chill for herding',
  path: '/api/herding/thermal-welfare',
  limit: 'herding-thermal-welfare',
  fields: {
    species: need.oneOf(LIVESTOCK_SPECIES),
    ambientTempC: need.number({ min: -60, max: 60 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    windSpeedMs: need.number({ min: 0, max: 100 }),
    solarLoad: need.oneOf(SOLAR_LOADS),
    headCount: maybe.integer({ min: 1 }),
    // Left out, the move is a routine one, which the heat and cold limits stop.
    emergencyMove: maybe.boolean(),
    // Left out, the limit of a shy mob applies.
    temperament: maybe.oneOf(HERD_TEMPERAMENTS),
  },
  evaluate: evaluateLivestockThermalWelfare,
})

export const LivestockTransportAction = defineAssessment({
  name: 'LivestockTransportAction',
  description: 'Verify EU Reg. 1/2005 livestock transport floor space, journey hours by species, age and purpose, and the 30 C heat ban',
  path: '/api/herding/transport-check',
  limit: 'herding-transport',
  fields: {
    species: need.oneOf(TRANSPORT_SPECIES),
    headCount: need.integer({ min: 1, max: 100_000 }),
    averageLiveweightKg: need.number({ min: 0.1, max: 2000 }),
    trailerFloorAreaM2: need.number({ min: 0.1, max: 1000 }),
    plannedJourneyHours: need.number({ min: 0, max: 1000 }),
    ambientTempC: need.number({ min: -60, max: 60 }),
    // Each of these is judged the stricter way when it is not given.
    type2VentilatedVehicle: maybe.boolean(),
    fitToTravelVetChecked: maybe.boolean(),
    unshornOrPregnant: maybe.boolean(),
    unweaned: maybe.boolean(),
    youngestAgeDays: maybe.integer({ min: 0, max: 20_000 }),
    withMother: maybe.boolean(),
    distanceKm: maybe.number({ min: 0, max: 20_000 }),
    purpose: maybe.oneOf(TRANSPORT_PURPOSES),
    crossBorder: maybe.boolean(),
    ownAnimalsWithin50Km: maybe.boolean(),
    continuousWater: maybe.boolean(),
    longJourneyAuthorisation: maybe.boolean(),
  },
  evaluate: evaluateLivestockTransport,
})

export const AquaculturePondAction = defineAssessment({
  name: 'AquaculturePondAction',
  description: 'Monitor farm pond dissolved oxygen (DO) and unionized toxic NH3 for carp/trout/zander',
  path: '/api/herding/aquaculture',
  limit: 'herding-aquaculture',
  fields: {
    pondName: maybe.string({ maxLength: 120 }),
    species: need.oneOf(POND_SPECIES),
    waterTempC: need.number({ min: -2, max: 45 }),
    dissolvedOxygenMgL: need.number({ min: 0, max: 60 }),
    waterPh: need.number({ min: 0, max: 14 }),
    totalAmmoniaTanMgL: need.number({ min: 0, max: 10_000 }),
  },
  evaluate: input => evaluateAquaculturePond({ ...input, pondName: input.pondName ?? '' }),
})

export const PoultryWelfareAction = defineAssessment({
  name: 'PoultryWelfareAction',
  description: 'Evaluate EU Dir. 2007/43 and German TierSchNutztV poultry stocking, NH3/CO2, and HPAI housing compliance',
  path: '/api/herding/poultry-welfare',
  limit: 'herding-poultry-welfare',
  fields: {
    productionType: need.oneOf(POULTRY_TYPES),
    birdCount: need.integer({ min: 1, max: 10_000_000 }),
    avgLiveWeightKg: need.number({ min: 0.01, max: 50 }),
    usableFloorAreaM2: need.number({ min: 0.1, max: 1_000_000 }),
    nh3Ppm: need.number({ min: 0, max: 10_000 }),
    co2Ppm: need.number({ min: 0, max: 1_000_000 }),
    litterMoisturePct: need.number({ min: 0, max: 100 }),
    cumulativeMortalityPct: need.number({ min: 0, max: 100 }),
    flockAgeDays: need.integer({ min: 0, max: 2000 }),
    hpaiHousingOrderActive: need.boolean(),
    popHolesOpen: need.boolean(),
    // Each of these allows more birds, so leaving it out keeps the lower limit.
    automatedClimateControl: maybe.boolean(),
    densityNotified: maybe.boolean(),
    extensiveOrOrganic: maybe.boolean(),
    previousCycleDensitiesKgPerM2: maybe.array(need.number({ min: 0, max: 500 }), { maxItems: 20 }),
  },
  evaluate: input => evaluatePoultryWelfare({ ...input, automatedClimateControl: input.automatedClimateControl ?? false }),
})

export const SwineWelfareAction = defineAssessment({
  name: 'SwineWelfareAction',
  description: 'Evaluate EU Dir. 2008/120, German TierSchNutztV swine space/climate, and SchwHaltHygV ASF lock',
  path: '/api/herding/swine-welfare',
  limit: 'herding-swine-welfare',
  fields: {
    pigCount: need.integer({ min: 1, max: 1_000_000 }),
    avgLiveWeightKg: need.number({ min: 1, max: 500 }),
    usablePenAreaM2: need.number({ min: 0.1, max: 1_000_000 }),
    nh3Ppm: need.number({ min: 0, max: 1000 }),
    co2Ppm: need.number({ min: 0, max: 100_000 }),
    h2sPpm: need.number({ min: 0, max: 1000 }),
    organicEnrichmentProvided: need.boolean(),
    strawOrRootingAccess: need.boolean(),
    schwarzWeissLockVerified: need.boolean(),
    visitorHoursSinceLastPigContact: need.number({ min: 0, max: 100_000 }),
    // Left out, the housing form counts neither a run nor an organic certificate.
    outdoorAccess: maybe.oneOf(PIG_OUTDOOR_ACCESS),
    runAreaM2: maybe.number({ min: 0, max: 1_000_000 }),
    organicCertified: maybe.boolean(),
  },
  evaluate: evaluateSwineWelfare,
})

export const EquineWelfareAction = defineAssessment({
  name: 'EquineWelfareAction',
  description: 'Evaluate German BMEL equine stall sizing, pasture fructan laminitis risk, ragwort, and FEC deworming',
  path: '/api/herding/equine-welfare',
  limit: 'herding-equine-welfare',
  fields: {
    withersHeightCm: need.number({ min: 50, max: 230 }),
    boxFloorAreaM2: need.number({ min: 0, max: 1000 }),
    dailyTurnoutHours: need.number({ min: 0, max: 24 }),
    overnightMinTempC: need.number({ min: -60, max: 50 }),
    morningSunny: need.boolean(),
    ragwortDetectedInPaddock: need.boolean(),
    fecalEggCountEpg: need.number({ min: 0, max: 100_000 }),
    metabolicLaminitisProne: need.boolean(),
  },
  evaluate: evaluateEquineWelfare,
})

export const MilkingRobotAction = defineAssessment({
  name: 'MilkingRobotAction',
  description: 'Evaluate AMS milking robot saturation, quarter conductivity mastitis alerts, and overdue fetch cows',
  path: '/api/herding/milking-robot',
  limit: 'herding-milking-robot',
  fields: {
    cowsAssignedToBox: need.integer({ min: 1, max: 500 }),
    dailyMilkingsCompleted: need.integer({ min: 0, max: 2000 }),
    robotFreeTimePct: need.number({ min: 0, max: 100 }),
    hoursSinceLongestCowMilking: need.number({ min: 0, max: 1000 }),
    quarterConductivityMsCm: need.number({ min: 0.1, max: 30 }),
    baselineConductivityMsCm: need.number({ min: 0.1, max: 30 }),
    cowYieldDropPct: need.number({ min: -100, max: 100 }),
  },
  evaluate: evaluateMilkingRobot,
})

export const SmallRuminantAction = defineAssessment({
  name: 'SmallRuminantAction',
  description: 'Evaluate sheep and goat lambing hypothermia, FAMACHA targeted worming, footrot, and shearing welfare',
  path: '/api/herding/small-ruminant',
  limit: 'herding-small-ruminant',
  fields: {
    species: need.oneOf(['sheep', 'goat']),
    eweOrDoeCount: need.integer({ min: 1, max: 1_000_000 }),
    lambingPenAreaM2: need.number({ min: 0.1, max: 1_000_000 }),
    newbornAirTempC: need.number({ min: -60, max: 60 }),
    newbornWindMs: need.number({ min: 0, max: 100 }),
    highestFamachaScore: need.oneOf([1, 2, 3, 4, 5]),
    wetPastureDays14d: need.integer({ min: 0, max: 14 }),
    fleeceLengthCm: maybe.number({ min: 0, max: 60, description: 'Sheep only. Without it shearing is reported as not assessed' }),
    forecastMaxTempC: need.number({ min: -60, max: 60 }),
  },
  evaluate: evaluateSmallRuminant,
})

export const CalfColostrumAction = defineAssessment({
  name: 'CalfColostrumAction',
  description: 'Evaluate calf colostrum Brix/IgG passive transfer, weaning readiness, and TierSchNutztV calf housing',
  path: '/api/herding/calf-colostrum',
  limit: 'herding-calf-colostrum',
  fields: {
    calfBirthWeightKg: need.number({ min: 5, max: 120 }),
    colostrumBrixPct: need.number({ min: 0, max: 60 }),
    hoursSinceBirthAtFirstFeed: need.number({ min: 0, max: 240 }),
    firstFeedVolumeLiters: need.number({ min: 0, max: 20 }),
    calfAgeWeeks: need.number({ min: 0, max: 104 }),
    housedIndividually: need.boolean(),
    hutchOrPenAreaM2PerCalf: need.number({ min: 0, max: 1000 }),
    starterGrainIntakeKgPerDay: need.number({ min: 0, max: 50 }),
    liveWeightKg: maybe.number({ min: 5, max: 1000, description: 'Decides the floor of a group pen. Without it calves over 8 weeks are held to 1.8 m2' }),
  },
  evaluate: evaluateCalfColostrum,
})

export const FenceEnergizerAction = defineAssessment({
  name: 'FenceEnergizerAction',
  description: 'Audit electric fence loop voltage (>= 4000 V Wolfschutz), earthing loss (<= 300 V), leakage mA, and Joules',
  path: '/api/security/fence-energizer',
  limit: 'security-fence-energizer',
  fields: {
    paddockName: maybe.string(),
    fenceVoltageV: need.number({ min: 0, max: 100_000 }),
    earthRodVoltageV: need.number({ min: 0, max: 100_000 }),
    leakageCurrentMa: need.number({ min: 0, max: 100_000 }),
    outputEnergyJoules: need.number({ min: 0, max: 1000 }),
    fenceLengthKm: need.number({ min: 0.01, max: 10_000 }),
    // Held to the wolf-protection voltage unless told it is not needed.
    wolfProtectionRequired: maybe.boolean(),
  },
  evaluate: input => evaluateFenceEnergizer({ ...input, paddockName: input.paddockName ?? '' }),
})

export const TransitionCowDcadAction = defineAssessment({
  name: 'TransitionCowDcadAction',
  description: 'Evaluate close-up dry-cow DCAD anion balance, milk-fever (Milchfieber) risk, and post-calving BHB ketosis',
  path: '/api/herding/transition-cow',
  limit: 'herding-transition-cow',
  fields: {
    groupName: maybe.string(),
    rationSodiumPctDm: need.number({ min: 0, max: 20 }),
    rationPotassiumPctDm: need.number({ min: 0, max: 20 }),
    rationChloridePctDm: need.number({ min: 0, max: 20 }),
    rationSulfurPctDm: need.number({ min: 0, max: 20 }),
    meanBloodBhbMmolL: need.number({ min: 0, max: 50 }),
    bodyConditionScore1To5: need.number({ min: 1, max: 5 }),
  },
  evaluate: input => evaluateTransitionCowDcad({ ...input, groupName: input.groupName ?? '' }),
})

export const LiverFlukeForecastAction = defineAssessment({
  name: 'LiverFlukeForecastAction',
  description: 'Compute Ollerenshaw monthly wetness index (Mt) for pasture liver-fluke (Fasciola hepatica) grazing risk',
  path: '/api/herding/liver-fluke',
  limit: 'herding-liver-fluke',
  fields: {
    pastureName: maybe.string(),
    monthlyRainfallMm: need.number({ min: 0, max: 5000 }),
    monthlyEvapotranspirationMm: need.number({ min: 0, max: 1000 }),
    rainDaysPerMonth: need.integer({ min: 0, max: 31 }),
    meanTempC: need.number({ min: -60, max: 60 }),
    standingWaterOrDitchMarginPresent: need.boolean(),
    species: need.oneOf(LIVER_FLUKE_SPECIES),
  },
  evaluate: input => evaluateLiverFlukeForecast({ ...input, pastureName: input.pastureName ?? '' }),
})
