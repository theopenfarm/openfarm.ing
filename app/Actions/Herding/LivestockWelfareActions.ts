import { defineAssessment, maybe, need } from '../../Support/assessment'
import { evaluateAquaculturePond, POND_SPECIES } from '../../Support/herding/aquaculture-pond'
import { evaluateBeekeepingCompliance } from '../../Support/herding/beekeeping-and-pollinator-law'
import { evaluateCalfColostrum } from '../../Support/herding/calf-colostrum'
import { evaluateCattleWelfare } from '../../Support/herding/cattle-welfare'
import { evaluateEmergencySlaughterCompliance, KILLING_PROCEDURES } from '../../Support/herding/emergency-slaughter'
import { evaluateEquineWelfare } from '../../Support/herding/equine-welfare'
import { evaluateBiosecurityAndAntimicrobial } from '../../Support/herding/herd-biosecurity-and-antimicrobial'
import { evaluateLiverFlukeForecast, LIVER_FLUKE_SPECIES } from '../../Support/herding/liver-fluke-forecast'
import { evaluateMutilationAndTraceability } from '../../Support/herding/livestock-mutilation-and-traceability'
import { evaluateLivestockTransport, TRANSPORT_PURPOSES, TRANSPORT_SPECIES } from '../../Support/herding/livestock-transport'
import { evaluateLivestockTransportFitness } from '../../Support/herding/livestock-transport-fitness'
import { evaluateMilkingRobot } from '../../Support/herding/milking-robot'
import { evaluatePastureOutdoorWelfare } from '../../Support/herding/pasture-and-outdoor-welfare'
import { evaluatePoultryWelfare, POULTRY_TYPES } from '../../Support/herding/poultry-welfare'
import { evaluateSmallRuminantWelfareAudit } from '../../Support/herding/sheep-goat-shearing-and-predator'
import { evaluateSmallRuminant } from '../../Support/herding/small-ruminant'
import { evaluateSowFarrowingWelfare } from '../../Support/herding/sow-farrowing-welfare'
import { evaluateSwineWelfare, PIG_OUTDOOR_ACCESS } from '../../Support/herding/swine-welfare'
import { evaluateLivestockThermalWelfare, HERD_TEMPERAMENTS, LIVESTOCK_SPECIES, SOLAR_LOADS } from '../../Support/herding/thermal-welfare'
import { evaluateTierHaltKennzGAndBarnClimate, TIERHALTKENNZG_TIERS } from '../../Support/herding/tierhaltkennzg-and-barn-climate'
import { evaluateTierSchGCompliance, TIERSCHG_SPECIES } from '../../Support/herding/tierschg-compliance'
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

export const TierSchGAuditAction = defineAssessment({
  name: 'TierSchGAuditAction',
  description: 'Audit holding and livestock operation against German TierSchG (§§ 1, 2, 3, 5, 11, 17) and TierSchNutztV duties',
  path: '/api/herding/tierschg-audit',
  limit: 'herding-tierschg-audit',
  fields: {
    species: need.oneOf(TIERSCHG_SPECIES),
    keeperSachkundeVerified: need.boolean(),
    dailyPhysicalInspectionDone: need.boolean(),
    sickPenAndVetProtocolReady: need.boolean(),
    waterAndFeedVerified: need.boolean(),
    mechanicallyVentilatedBarn: need.boolean(),
    ventilationAlarmTestedWithin30Days: maybe.boolean(),
    emergencyBackupPowerReady: maybe.boolean(),
    electricProdsOrShockDevicesUsed: need.boolean(),
    automatedHerdingActive: need.boolean(),
    humanAuthorisationAndAbortReady: maybe.boolean(),
    commercialThirdPartyService: need.boolean(),
    section11PermitRef: maybe.string({ maxLength: 120 }),
    section11PermitExpiresAtIso: maybe.timestamp(),
    painfulProcedurePlanned: need.boolean(),
    anaesthesiaAndAnalgesiaProvided: maybe.boolean(),
    permanentTetheringUsed: need.boolean(),
    calfAgeWeeks: maybe.number({ min: 0, max: 104 }),
    calfIndividualPenUsed: maybe.boolean(),
    calfPenFloorAreaM2PerHead: maybe.number({ min: 0, max: 500 }),
    calfLiveweightKg: maybe.number({ min: 10, max: 1200 }),
    calfVisualAndTactileContact: maybe.boolean(),
    calfRoughageAndIronFromDay8: maybe.boolean(),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluateTierSchGCompliance,
})

export const CattleWelfareAction = defineAssessment({
  name: 'CattleWelfareAction',
  description: 'Audit dairy and beef cattle housing and pasture against TierSchG §§ 2-3 and BMEL Leitlinien Rinderhaltung',
  path: '/api/herding/cattle-welfare',
  limit: 'herding-cattle-welfare',
  fields: {
    herdName: maybe.string({ maxLength: 120 }),
    cowCount: need.integer({ min: 1, max: 50_000 }),
    usableCubicleCount: need.integer({ min: 0, max: 50_000 }),
    calvingBoxCount: need.integer({ min: 0, max: 1000 }),
    calvingBoxMinAreaM2: need.number({ min: 0, max: 1000 }),
    drinkingTroughCount: need.integer({ min: 0, max: 5000 }),
    electroTrainerKuhtrainerInstalled: need.boolean(),
    onPasture: need.boolean(),
    ambientTempC: need.number({ min: -50, max: 60 }),
    pastureShadeOrShelterAvailable: maybe.boolean(),
    monthsSinceLastHoofTrimming: need.number({ min: 0, max: 60 }),
    lameCowsPercent: need.number({ min: 0, max: 100 }),
  },
  evaluate: evaluateCattleWelfare,
})

export const EmergencySlaughterAction = defineAssessment({
  name: 'EmergencySlaughterAction',
  description: 'Evaluate Reg. (EC) 1099/2009, Reg. 1/2005 non-ambulatory ban, Reg. 853/2004 emergency slaughter, and TierSchG §4a stunning compliance',
  path: '/api/herding/emergency-slaughter-check',
  limit: 'herding-emergency-slaughter',
  fields: {
    species: need.oneOf(['cattle', 'pigs', 'sheep', 'goats', 'horses'] as const),
    procedure: need.oneOf(KILLING_PROCEDURES),
    animalNonAmbulatoryOrSeverelyInjured: need.boolean(),
    operatorSlaughterSachkundeOrVetVerified: need.boolean(),
    effectiveStunningVerified: need.boolean(),
    backupStunnerImmediatelyAvailable: need.boolean(),
    unconsciousnessVerifiedBeforeBleeding: need.boolean(),
    anteMortemVetCertificateIssued: maybe.boolean(),
    tamgMeatWithdrawalCleared: maybe.boolean(),
    hoursToSlaughterhouse: maybe.number({ min: 0, max: 72 }),
    carcassRefrigeratedInTransit: maybe.boolean(),
  },
  evaluate: evaluateEmergencySlaughterCompliance,
})

export const SowWelfareAction = defineAssessment({
  name: 'SowWelfareAction',
  description: 'Audit sow farrowing pens, 5-day crate limit, 5.0 m^2 mating groups, weaning age, and non-routine tail-docking under TierSchNutztV §30 & Dir. 2008/120/EC',
  path: '/api/herding/sow-welfare',
  limit: 'herding-sow-welfare',
  fields: {
    farrowingPenAreaM2: need.number({ min: 0, max: 100 }),
    farrowingCrateConfinementDays: need.number({ min: 0, max: 60 }),
    matingCenterGroupAreaM2PerSow: need.number({ min: 0, max: 100 }),
    matingCenterIndividualCrateUsed: need.boolean(),
    pigletWeaningAgeDays: need.integer({ min: 0, max: 120 }),
    dedicatedDisinfectedRearingUnit: maybe.boolean(),
    tailDockingPerformed: need.boolean(),
    tailDockingNecessityDeclarationCurrent: maybe.boolean(),
    tailBitingRiskFactorsRemediated: maybe.boolean(),
    nestBuildingMaterialProvided: need.boolean(),
  },
  evaluate: evaluateSowFarrowingWelfare,
})

export const MutilationTraceabilityAction = defineAssessment({
  name: 'MutilationTraceabilityAction',
  description: 'Audit TierSchG §§ 4c/5/6 anaesthesia & non-therapeutic mutilation bans, TierSchNutztV §11 calf water/roughage/iron, and ViehVerkV / EU 2016/429 7-day HIT-Datenbank traceability',
  path: '/api/herding/mutilation-traceability-check',
  limit: 'herding-mutilation-traceability',
  fields: {
    species: need.oneOf(['cattle', 'swine', 'sheep_goat', 'poultry'] as const),
    procedure: need.oneOf(['none', 'piglet_castration', 'calf_disbudding_or_dehorning', 'lamb_tail_docking', 'laying_hen_beak_trimming', 'male_chick_culling'] as const),
    anaesthesiaAndAnalgesiaVerified: need.boolean(),
    licensedVetOrCertifiedOperator: need.boolean(),
    calvesKept: maybe.boolean(),
    calfFreeWaterFromDay1: maybe.boolean(),
    calfRoughageFromDay8: maybe.boolean(),
    calfHemoglobinMmolPerL: maybe.number({ min: 0, max: 30 }),
    earTagsAppliedWithin7Days: maybe.boolean(),
    hitDatabaseReportedWithin7Days: maybe.boolean(),
    livestockRegisterBestandsregisterCurrent: need.boolean(),
  },
  evaluate: evaluateMutilationAndTraceability,
})

export const LivestockTransportFitnessAction = defineAssessment({
  name: 'LivestockTransportFitnessAction',
  description: 'Evaluate Reg. (EC) 1/2005 fitness to travel, German TierSchTrV §10 28-day calf age & 8-hour slaughter cap, thermal limits, and driver competency',
  path: '/api/herding/transport-fitness-check',
  limit: 'herding-transport-fitness',
  fields: {
    species: need.oneOf(['cattle', 'calf', 'swine', 'sheep_goat', 'equine', 'poultry'] as const),
    plannedJourneyHours: need.number({ min: 0, max: 240 }),
    plannedDistanceKm: need.number({ min: 0, max: 20_000 }),
    isSlaughterTransport: need.boolean(),
    isCrossBorderEuJourney: need.boolean(),
    youngestAnimalAgeDays: maybe.integer({ min: 0, max: 10_000 }),
    anyAnimalUnfitLateGestationOrInjured: need.boolean(),
    ambientTempC: need.number({ min: -50, max: 60 }),
    vehicleActiveClimateControlVerified: need.boolean(),
    transporterAuthorisationValid: need.boolean(),
    driverCompetencyCertificateValid: need.boolean(),
    journeyLogApprovedIfOver8h: maybe.boolean(),
    withMother: maybe.boolean(),
    ownAnimalsWithin50Km: maybe.boolean(),
    type2ApprovedVehicle: maybe.boolean(),
    longJourneyAuthorisation: maybe.boolean(),
    unweaned: maybe.boolean(),
    continuousWater: maybe.boolean(),
    averageLiveweightKg: maybe.number({ min: 0.1, max: 2000 }),
  },
  evaluate: evaluateLivestockTransportFitness,
})

export const TierHaltKennzGAction = defineAssessment({
  name: 'TierHaltKennzGAction',
  description: 'Audit German TierHaltKennzG Levels 1-5 animal husbandry labelling, authority Kennnummer, and TierSchNutztV barn NH3/CO2/H2S/daylight/noise limits',
  path: '/api/herding/tierhaltkennzg-check',
  limit: 'herding-tierhaltkennzg',
  fields: {
    barnName: need.string({ maxLength: 120 }),
    declaredTier: need.oneOf(TIERHALTKENNZG_TIERS),
    authorityRegistrationKennnummer: maybe.string({ maxLength: 80 }),
    extraSpacePercentAboveMinimum: need.number({ min: 0, max: 500 }),
    structuredRoughageAndFunctionalAreasProvided: need.boolean(),
    outdoorClimateContactVerified: need.boolean(),
    permanentOutdoorRunOrPastureVerified: need.boolean(),
    euOrganicCertified: need.boolean(),
    ammoniaPpm: need.number({ min: 0, max: 500 }),
    co2Ppm: need.number({ min: 0, max: 50_000 }),
    h2sPpm: need.number({ min: 0, max: 500 }),
    daylightLux: need.number({ min: 0, max: 100_000 }),
    daylightHoursPerDay: need.number({ min: 0, max: 24 }),
    continuousNoiseDbA: need.number({ min: 0, max: 150 }),
    mechanicallyVentilated: need.boolean(),
    backupGeneratorAndAlarmTestedWithin30Days: maybe.boolean(),
  },
  evaluate: evaluateTierHaltKennzGAndBarnClimate,
})

export const BiosecurityAntimicrobialAction = defineAssessment({
  name: 'BiosecurityAntimicrobialAction',
  description: 'Audit German TAMG §58 antimicrobial therapy frequency Kennzahl 1/2, Reg. (EU) 2022/1255 reserve-antibiotic & prophylaxis bans, TÄHAV §12c antibiogram, and SchwHaltHygV biosecurity',
  path: '/api/herding/biosecurity-antimicrobial-check',
  limit: 'herding-biosecurity-antimicrobial',
  fields: {
    speciesGroup: need.oneOf(['fattening_pigs', 'piglets', 'beef_cattle', 'dairy_calves', 'broilers', 'turkeys'] as const),
    holdingTherapyFrequency: need.number({ min: 0, max: 500 }),
    nationalKennzahl1Median: need.number({ min: 0, max: 500 }),
    nationalKennzahl2Quartile3: need.number({ min: 0, max: 500 }),
    veterinaryActionPlanSubmitted: maybe.boolean(),
    humanReserveAntimicrobialUsed: need.boolean(),
    hpCiaCephalosporinOrFluoroquinoloneUsed: need.boolean(),
    tahavAntibiogramOnFile: maybe.boolean(),
    routineProphylacticGroupUsePlanned: need.boolean(),
    perimeterFenceAndHygieneLockVerified: need.boolean(),
    newStockQuarantinePen21DaysVerified: need.boolean(),
    renderingPickupOutsideCleanZone: need.boolean(),
    pestControlLogCurrent: need.boolean(),
  },
  evaluate: evaluateBiosecurityAndAntimicrobial,
})

export const PastureOutdoorWelfareAction = defineAssessment({
  name: 'PastureOutdoorWelfareAction',
  description: 'Audit TierSchG §2 & BMEL year-round outdoor pasture keeping (Witterungsschutz, dry lying area, frost-free water, toxic plants, equine fencing, mud depth)',
  path: '/api/herding/pasture-welfare-check',
  limit: 'herding-pasture-welfare',
  fields: {
    species: need.oneOf(['cattle', 'sheep_goat', 'equine', 'outdoor_swine'] as const),
    ambientTempC: need.number({ min: -50, max: 60 }),
    heavyRainOrWindChillActive: need.boolean(),
    weatherShelterAndDryLyingAreaForAll: need.boolean(),
    shadeAvailableInHeat: need.boolean(),
    frostFreePotableWaterVerified: need.boolean(),
    dailyPhysicalInspectionLogged: need.boolean(),
    toxicPlantSweepCompleted: need.boolean(),
    barbedWireUsedOnPerimeter: need.boolean(),
    mudDepthAtFeedOrWaterCm: need.number({ min: 0, max: 200 }),
  },
  evaluate: evaluatePastureOutdoorWelfare,
})

export const BeekeepingComplianceAction = defineAssessment({
  name: 'BeekeepingComplianceAction',
  description: 'Audit German BienSeuchV §§ 1a/5/11/15, TierGesG §4 & TAMG apiary registration, AFB Gesundheitszeugnis, Sperrbezirk bans, and Varroa treatment',
  path: '/api/herding/beekeeping-compliance-check',
  limit: 'herding-beekeeping-compliance',
  fields: {
    apiaryName: need.string({ maxLength: 120 }),
    registeredWithVeterinaeramtAndTsk: need.boolean(),
    migratoryRelocationPlanned: need.boolean(),
    afbHealthCertificateMonthsOld: maybe.number({ min: 0, max: 120 }),
    insideActiveAfbRestrictedZone: need.boolean(),
    veterinaryMovementExemptionRef: maybe.string({ maxLength: 120 }),
    annualVarroaTreatmentCompleted: need.boolean(),
    onlyAuthorisedVarroaTreatmentsUsed: need.boolean(),
    notifiableBeeDiseaseSuspected: need.boolean(),
    veterinaeramtNotifiedImmediately: maybe.boolean(),
  },
  evaluate: evaluateBeekeepingCompliance,
})

export const SmallRuminantWelfareAuditAction = defineAssessment({
  name: 'SmallRuminantWelfareAuditAction',
  description: 'Audit TierSchG §2 sheep shearing & footrot duties, TierSchHuV guardian dogs, Wolfsabweisender Grundschutz fences, and ViehVerkV §34 double ID',
  path: '/api/herding/small-ruminant-welfare-audit',
  limit: 'herding-small-ruminant-welfare',
  fields: {
    flockName: need.string({ maxLength: 120 }),
    isWooledSheepBreed: need.boolean(),
    monthsSinceLastShearing: maybe.number({ min: 0, max: 120 }),
    footrotLamenessPercent: need.number({ min: 0, max: 100 }),
    hoofTreatmentPlanActive: need.boolean(),
    inWolfTerritory: need.boolean(),
    electricFenceHeightCm: need.number({ min: 0, max: 500 }),
    electricFenceVoltageV: need.number({ min: 0, max: 20_000 }),
    perimeterClosedWithNoGroundGapOver20cm: need.boolean(),
    guardianDogsDeployed: need.boolean(),
    guardianDogShelterWaterAndWarningSignsVerified: maybe.boolean(),
    allAnimalsOver9MonthsDoubleTagged: need.boolean(),
    annualHitJan1StichtagsmeldungFiled: need.boolean(),
  },
  evaluate: evaluateSmallRuminantWelfareAudit,
})
