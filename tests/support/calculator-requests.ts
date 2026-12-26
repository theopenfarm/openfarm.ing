import type { callAction } from './call-action'
import FieldScienceAction from '../../app/Actions/Agronomy/FieldScienceAction'
import * as spray from '../../app/Actions/Agronomy/SprayComplianceAction'
import { BbchForecastAction, DamageClaimAction, OilseedRapeAutumnAction, SeedingPlanAction, SpectralPassAction, StripTrialAction } from '../../app/Actions/Agronomy/CropPlanningActions'
import { BeeProtectionAction, BufferCheckAction, CopperFungicideCapAction, DiseaseRiskAction, DriftWaterMatrixAction, DuevRedZoneCheckAction, GaecCapAction, IpmComplianceAction, MrlResidueCheckAction, MycotoxinGuardAction, PflSchGGateAction, PppAuthorisationAction, PppDisposalAction, PppStorageCheckAction, ResistanceCheckAction, SeedBiocontrolAction, SeedPotatoVirusAction, SprayerWashpadAction, SubstanceBanCheckAction, TankMixAction, ThermalInversionSprayAction, WeedThresholdAction, WsgProtectionAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { BiodiversityHedgerowAction, CrcfMrvAction, CsaFarmBoxAction, DecarbonizationScope3Action, FarmSuccessionDscrAction, FarmVendingAction, GapSubsidyAction, GrainHedgingAction, GrossMarginAction, LandValuationAction, ParametricInsuranceAction } from '../../app/Actions/Agronomy/FarmFinanceActions'
import { DrainageNitrateAction, FertigationAction, ManureSeparatorAction, NutrientBalanceAction, SlurrySpreadingAction, SlurryStorageCapacityAction, TileDrainageAction } from '../../app/Actions/Agronomy/NutrientActions'
import { CompostBiocharAction, CoverCropBiologyAction, CropRotationAction, CtfTramlineAction, GypsumLimeAction, SoilCompactionAction, SoilErosionAction, SoilLabAction, SoilSensorCalAction } from '../../app/Actions/Agronomy/SoilActions'
import { ApiaryPollinatorAction, AsparagusRidgeAction, ForestryWildfireAction, GreenhouseVpdAction, HopsTrellisAction, OrchardFrostAction, PomeFruitStreifAction, SoftFruitTunnelAction, SugarBeetClampAction, ViticultureAction } from '../../app/Actions/Agronomy/SpecialtyCropActions'
import { BiogasFermenterAction, ColdChainReeferAction, ColdStorageTuberAction, GrainBakingQualityAction, GrainDryingAction, SilageBiogasAction, SiloCo2AerationAction, WoodchipBiomassAction } from '../../app/Actions/Agronomy/StorageActions'
import { EudrCarbonAction, HofladenRecallAction, OrganicAuditAction, PlasticsRecyclingAction, SeedPassportAction } from '../../app/Actions/Agronomy/TraceabilityActions'
import { FloodHydrologyAction, IrrigationSalinityAction, RainwaterHarvestAction, WaterBalanceAction } from '../../app/Actions/Agronomy/WaterActions'
import { ThermalWelfareAction } from '../../app/Actions/Herding/LivestockWelfareActions'

type Calculator = Parameters<typeof callAction>[0]

/** Every calculator that needs no sign-in: its path, its action, and a body it can answer. */
export const OPEN_CALCULATORS: [path: string, action: Calculator, body: Record<string, unknown>][] = [
  ['/api/agronomy/resistance-check', ResistanceCheckAction, { proposedHracGroup: 2, targetWeed: 'blackgrass', seasonYear: 2026, history: [{ seasonYear: 2025, hracGroup: 15 }] }],
  ['/api/agronomy/nutrient-balance', NutrientBalanceAction, {
    seasonYear: 2026, arableHectares: 100, mineralNitrogenKg: 10_000, organicManureNitrogenKg: 4_000, legumeFixationNitrogenKg: 0, harvestNitrogenOfftakeKg: 11_000,
    mineralP2o5Kg: 2_000, organicP2o5Kg: 1_500, harvestP2o5OfftakeKg: 3_400,
  }],
  ['/api/agronomy/bbch-forecast', BbchForecastAction, { crop: 'orchard', accumulatedGdd: 260 }],
  ['/api/agronomy/buffer-check', BufferCheckAction, {
    parcelVertices: [[10, 52.6], [10.002, 52.6], [10.002, 52.602]],
    sensitiveFeatures: [{ kind: 'waterway', geometry: { type: 'LineString', coordinates: [[10, 52.59], [10.002, 52.59]] } }],
  }],
  ['/api/agronomy/gross-margin', GrossMarginAction, {
    crop: 'Winter wheat', hectares: 100, expectedYieldTonnesHa: 8.2, marketPriceEurPerTonne: 215, seedCostEurHa: 95, blanketFertiliserEurHa: 240,
    blanketPlantProtectionEurHa: 165, blanketMachineryFuelEurHa: 140, targetedAreaShare: 0.25, droneServiceCostEurHa: 28, expectedYieldUpliftPercent: 0,
  }],
  ['/api/agronomy/gap-subsidy', GapSubsidyAction, { applicationYear: 2026, arableHectares: 100, diverseCropRotationEligible: true }],
  ['/api/agronomy/disease-risk', DiseaseRiskAction, {
    crop: 'winter_wheat', bbchStage: 65, avgTempC: 19, relativeHumidityPercent: 88, rainfall48hMm: 14, leafWetnessHours48h: 22,
  }],
  ['/api/agronomy/water-balance', WaterBalanceAction, {
    crop: 'potato', bbchStage: 55, tMinC: 12, tMaxC: 27, effectiveRainfallMm7d: 4, soilAvailableWaterCapacityMm: 120, currentSoilWaterPercentNfk: 54,
  }],
  ['/api/agronomy/soil-lab', SoilLabAction, { soilTexture: 'loam', ph: 6, p2o5MgPer100g: 14, k2oMgPer100g: 16, mgMgPer100g: 8 }],
  ['/api/agronomy/spectral', SpectralPassAction, { zones: [{ zoneId: 'Z-1', fieldName: 'North', areaHectares: 18, red: 0.06, redEdge: 0.21, nir: 0.44 }] }],
  ['/api/agronomy/damage-claim', DamageClaimAction, {
    farmName: 'Hof', fieldName: 'South', crop: 'Maize', cause: 'hail', discoveredAtIso: '2026-06-10T08:00:00Z',
    expectedYieldTonnesHa: 42, marketPriceEurPerTonne: 55, polygons: [{ areaHectares: 2.5, severityPct: 70 }],
  }],
  ['/api/herding/thermal-welfare', ThermalWelfareAction, { species: 'sheep', ambientTempC: 4, relativeHumidityPct: 80, windSpeedMs: 9, solarLoad: 'shaded' }],
  ['/api/agronomy/seeding-plan', SeedingPlanAction, {
    crop: 'Winter wheat', fieldHectares: 28, targetPlantsPerM2: 320, thousandGrainWeightG: 46, germinationPercent: 94, purityPercent: 99, fieldEmergenceLossPercent: 10,
  }],
  ['/api/agronomy/tank-mix', TankMixAction, {
    waterVolumeLHa: 200, waterPh: 7, waterHardnessDh: 10, requiredDriftReductionPct: 90,
    components: [{ productName: 'Glyphosate 360', formulation: 'SL', chemicalFamily: 'glyphosate', ratePerHa: 3, unit: 'L' }],
  }],
  ['/api/agronomy/eudr-carbon', EudrCarbonAction, {
    farmName: 'Hof', parcels: [{ parcelId: 'P-1', commodity: 'cattle_beef', areaHectares: 35, centroidLat: 48.6, centroidLon: 12.2, landUsePriorTo2020Dec31: 'permanent_grassland' }],
  }],
  ['/api/agronomy/orchard-frost', OrchardFrostAction, {
    crop: 'apple', hectares: 8, accumulatedChillHoursBelow7C: 840, bloomStage: 'full_bloom', forecastMinTempC: -2.2, inversionTempAt15mC: 1.4, frostDurationHours: 5,
  }],
  ['/api/agronomy/greenhouse-vpd', GreenhouseVpdAction, { airTempC: 21, leafTempC: 20, relativeHumidityPct: 72, co2Ppm: 650, roofVentOpenPct: 10 }],
  ['/api/agronomy/apiary', ApiaryPollinatorAction, { hiveCount: 12, naturalMiteDropPerDay: 3, monthNumber: 8, nearbySprayScheduledWithin48h: false }],
  ['/api/agronomy/organic-audit', OrganicAuditAction, {
    crops: [{ crop: 'Weizen', kind: 'arable', sowingDateIso: '2026-10-05' }], conversionStartIso: '2024-03-01', proposedInputSubstances: ['neem_extract'], conventionalNeighborBufferM: 8, parallelConventionalSameCrop: false,
  }],
  ['/api/agronomy/hofladen-recall', HofladenRecallAction, {
    mode: 'label', productName: 'Quark', producerName: 'Hof', lotCode: 'Q-1', packedAtIso: '2026-06-10T08:00:00Z', shelfLifeDays: 7, ingredients: ['Milch'], allergens: ['milk'], netWeightGrams: 250,
  }],
  ['/api/agronomy/drainage-nitrate', DrainageNitrateAction, {
    drainageNitrateMgPerL: 32, autumnResidualNminKgHa: 40, soilMoistureDeficitMm: 20, catchCropEstablished: true, controlledWeirInstalled: false,
  }],
  ['/api/agronomy/parametric-insurance', ParametricInsuranceAction, {
    policyNumber: 'WIX-99', insuredHectares: 12, sumInsuredEurPerHa: 900, seasonalRainMm: 100, baseline30YrRainMm: 240, floweringHeatDaysAbove32C: 2,
  }],
  ['/api/agronomy/soil-erosion', SoilErosionAction, { slopePercent: 6, slopeLengthM: 90, tillageMode: 'mulch_till' }],
  ['/api/agronomy/forestry', ForestryWildfireAction, { hectares: 12, dominantSpecies: 'pine', airTempMaxC: 24, relativeHumidityPct: 45, daysSinceRain: 6 }],
  ['/api/agronomy/viticulture', ViticultureAction, { mustWeightOechsle: 82, titratableAcidityGL: 8.1, rainfall24hMm: 4, nightMinTempC: 11, leafWetnessHours: 5 }],
  ['/api/agronomy/strip-trial', StripTrialAction, {
    cropPriceEurPerDt: 22, extraTreatmentCostEurHa: 35, pairs: [{ controlYieldDtHa: 78, treatmentYieldDtHa: 83 }, { controlYieldDtHa: 76, treatmentYieldDtHa: 81.5 }],
  }],
  ['/api/agronomy/fertigation', FertigationAction, { targetEcMsCm: 2.2, sourceWaterEcMsCm: 0.5, dripLinePh: 5.9, singleStockTankMode: false, salts: ['calcium_nitrate', 'mkp_phosphate'] }],
  ['/api/agronomy/assess', FieldScienceAction, { compaction: { rainfallLast72hMm: 5, topsoilMoisturePercent: 22, clayPercent: 20, machineryAxleLoadTonnes: 6 } }],
  ['/api/agronomy/weather-window', spray.WeatherWindowAction, { airTempC: 18, relativeHumidityPercent: 60 }],
  ['/api/agronomy/mission-split', spray.MissionSplitAction, {
    treatedHectares: 15, applicationRateLPerHa: 20, tankCapacityL: 30, batteryEnduranceMinutes: 18, coverageRateHaPerMin: 0.22, returnMinutes: 2,
  }],
  ['/api/fleet/dock-energy', spray.DockEnergyAction, {
    batteryCapacityWh: 5120, currentSocPercent: 70, solarArrayWattsPeak: 800, expectedSunHoursNext48h: 6, baseLoadWatts: 35, ambientTempC: 8, plannedDroneCharges48h: 4, energyPerDroneChargeWh: 380,
  }],
  ['/api/agronomy/slurry-gate', SlurrySpreadingAction, {
    dateIso: '2026-04-12T08:00:00Z', landCover: 'permanent_grassland', applicationMethod: 'trailing_shoe', nRateKgHa: 60, soilFrozen: false,
    snowCovered: false, waterlogged: false, slopePercent: 2, distanceToWaterwayM: 25, nitratePollutedArea: false,
  }],
  ['/api/agronomy/crop-rotation', CropRotationAction, { previousCropsOldestFirst: ['oats', 'maize'], proposedNextCrop: 'winter_barley' }],
  ['/api/agronomy/grain-drying', GrainDryingAction, { crop: 'wheat', wetTonnes: 80, initialMoisturePct: 18 }],
  ['/api/agronomy/silage-biogas', SilageBiogasAction, {
    substrate: 'maize_silage', clampWidthM: 10, clampHeightM: 3, clampLengthM: 40, freshMassTonnes: 900, dryMatterPct: 34, dailyFeedOutTonnes: 9, season: 'winter',
  }],
]

/** Every calculator added after the first set, its path below /api/agronomy and one complete request. */
export const AGRONOMY_CALCULATORS: [Calculator, string, Record<string, unknown>][] = [
  [SoilCompactionAction, 'soil-compaction', { wheelLoadKn: 42, tirePressureBar: 1.6, tireWidthMm: 650, soilTexture: 'loam', soilMoisturePctFieldCapacity: 78, passesCount: 2 }],
  [CompostBiocharAction, 'compost-biochar', { carbonPct: 36, nitrogenPct: 1.3, moisturePct: 55, peakCoreTempC: 62, daysAbove55C: 15, daysAbove65C: 2 }],
  [ColdStorageTuberAction, 'cold-storage', { cropUse: 'processing_chips', stage: 'holding', storeTempC: 8.2, coolingRateCPerDay: 0.3, relativeHumidityPct: 92, co2Ppm: 1800, roofSurfaceTempC: 10.5, daysSinceSproutTreatment: 14 }],
  [SeedPassportAction, 'seed-passport', { botanicalName: 'Triticum aestivum', memberStateRegistration: 'DE-BY-10428', traceabilityLotCode: 'WW-04', originCountryIso2: 'DE', seedCategory: 'z_saatgut', germinationPct: 94, purityPct: 99, nominalTkwGrams: 46, measuredTkwGrams: 48, targetPlantsPerM2: 320, quarantinePestFlags: [] }],
  [FloodHydrologyAction, 'flood-hydrology', { catchmentHectares: 85, forecastRainfallMm24h: 48, soilGroup: 'C', antecedentMoisture: 'AMC_II_NORMAL', riverGaugeCm: 410, leveeCrestCm: 500, riverRiseCmPerHour: 6, livestockPresentInFloodplain: true, polderPumpsOnline: 1, polderPumpsRequired: 2 }],
  [IrrigationSalinityAction, 'irrigation-salinity', { ecwDsPerM: 1.1, naMeqPerL: 5.5, caMeqPerL: 3.2, mgMeqPerL: 1.8, cropThresholdEceDsPerM: 2.5, waterPh: 7.4, ironMgPerL: 0.4, bicarbonateMeqPerL: 2.1, suspendedSolidsMgPerL: 35 }],
  [DecarbonizationScope3Action, 'decarbonization-scope3', { commodity: 'wheat_tonnes', annualOutputTonnes: 850, dieselLitersPerYear: 28_000, hvo100SharePct: 50, electricTractorKwhPerYear: 12_000, gridEmissionFactorGCo2PerKwh: 180, syntheticNitrogenKgPerYear: 18_000, entericMethaneTonnesCo2e: 0, purchasedFeedScope3TonnesCo2e: 0, processorBonusEurPerTonne: 14 }],
  [ColdChainReeferAction, 'cold-chain', { product: 'raw_milk', tempSamplesC: [3.8, 4.1, 4.4], sampleIntervalMinutes: 15 }],
  [MycotoxinGuardAction, 'mycotoxin', { commodity: 'milling_wheat', precedingCropIsMaize: false, noTillResidueOnSurface: false, floweringRainfallMm: 18 }],
  [WeedThresholdAction, 'weed-threshold', { species: 'blackgrass_alopecurus', weedDensityPlantsPerM2: 28, cropYieldPotentialTonnesPerHa: 8.2, grainPriceEurPerTonne: 225, cropBbchStage: 25, herbicideResistanceSuspected: false, broadcastCostEurPerHa: 78, mechanicalHoeCostEurPerHa: 44, spotSprayCoveragePct: 28 }],
  [CoverCropBiologyAction, 'cover-crop', { legumeSharePct: 40, biomassDryMatterTonnesPerHa: 4, sowingDateIso: '2026-08-20', terminationDateIso: '2027-02-15', winterMinTempC: -9, frostSensitiveMix: true, earthwormsPerM2: 130, soilOrganicMatterPct: 3.4 }],
  [GrainHedgingAction, 'grain-hedging', { commodity: 'milling_wheat', expectedHarvestTonnes: 600, alreadyForwardSoldTonnes: 150, proposedNewSaleTonnes: 150, matifFuturesEurPerTonne: 242, regionalBasisEurPerTonne: -12, breakEvenCostEurPerTonne: 198, isPreHarvest: true, initialMarginPct: 12 }],
  [HopsTrellisAction, 'hops-trellis', { trellisHeightM: 7, canopyWetFromRain: false, forecastGustKmh: 52, anchorCableAgeYears: 8, meanTempC: 19, leafWetnessHours24h: 9, sprayerWindSpeedMs: 2.4, distanceToWaterOrDwellingM: 25 }],
  [SugarBeetClampAction, 'sugar-beet', { grossBeetTonnes: 680, dirtTarePct: 9, sugarContentPct: 17.8, clampCoreTempC: 6.5, forecastMinAirTempC: -1, daysInClamp: 18, fleeceCoverDeployed: false, cercosporaInfectedLeavesPct: 2, truckPayloadTonnes: 25 }],
  [RainwaterHarvestAction, 'rainwater-harvest', { roofAreaM2: 1800, roofMaterial: 'metal_or_glass', annualRainfallMm: 760, cisternCapacityM3: 120, currentCisternFillM3: 82, dailyWaterDemandM3: 4.5, potableWaterEurPerM3: 2.4 }],
  [CsaFarmBoxAction, 'csa-farmbox', { smallBoxSubscribers: 90, familyBoxSubscribers: 65, smallBoxWeightKg: 4.5, familyBoxWeightKg: 8, availableHarvestKg: 1020, smallBoxPriceEur: 22, familyBoxPriceEur: 36, packagingAndDeliveryCostPerBoxEur: 5.5, routeDurationHours: 4.5, coldPackAutonomyHours: 6.5 }],
  [LandValuationAction, 'land-valuation', { hectares: 18, bodenpunkte: 68, regionalBodenrichtwertEurPerM2: 3.8, hasIrrigationRight: false, hasAgriPvOrWindPotential: false, expectedNetContributionMarginEurPerHa: 1150, askingRentEurPerHa: 490 }],
  [CtfTramlineAction, 'ctf-tramline', { baseModuleWidthM: 9, combineHeaderWidthM: 9, seedDrillWidthM: 9, sprayerBoomWidthM: 27, tireTrackWidthM: 0.65, arableHectares: 180 }],
  [BiogasFermenterAction, 'biogas-fermenter', { regime: 'mesophilic', digesterTempC: 40.5, fosMgPerL: 2800, tacMgPerL: 9500, rawBiogasH2sPpm: 650, cleanedBiogasH2sPpm: 80, methanePct: 53, gasholderFillPct: 68 }],
  [WoodchipBiomassAction, 'woodchip-biomass', { speciesGroup: 'spruce_softwood', moisturePct: 24, ashPct: 0.8, bulkVolumeSrm: 140, pileCoreTempC: 32, heatingOilEurPerLiter: 1.05 }],
  [FarmVendingAction, 'farm-vending', { chillerTempC: 4, slots: [{ sku: 'EGGS-10', category: 'eggs_produce', stockRemaining: 8, restockThreshold: 3, ageGateEnabled: false }], expectedCashEur: 240, countedCashEur: 238 }],
  [PlasticsRecyclingAction, 'plastics-recycling', { silageFilmKg: 180, baleNetWrapKg: 45, mulchFilmKg: 60, mulchCertifiedEn17033: false, filmFieldExposureMonths: 6, broomCleanSorted: true }],
  [CrcfMrvAction, 'crcf-mrv', { practiceType: 'soil_carbon_farming', grossRemovedTonnesCo2e: 160, baselineVerifiedByLabOrModel: true, additionalityProven: true, monitoringCommitmentYears: 10, coBenefitBiodiversityPositive: true, tillageReversalEventDetected: false }],
  [GypsumLimeAction, 'gypsum-lime', { soilTexture: 'loam', subsoilPh: 5.4, exchangeableSodiumPct: 2.5, caToMgRatio: 6.5, cecMeqPer100g: 16 }],
  [SoftFruitTunnelAction, 'soft-fruit-tunnel', { crop: 'strawberry', tunnelAreaHectares: 2.5, peakDayTempC: 26, nightRelativeHumidityPct: 84, nightLeafDewHours: 4, expectedFlushKgPerHa: 950, pickerProductivityKgPerHour: 18, shiftHours: 7 }],
  [ManureSeparatorAction, 'manure-separator', { rawSlurryM3: 2400, rawDryMatterPct: 8.5, rawTotalNKgPerM3: 4.8, rawP2o5KgPerM3: 2.1, separatorType: 'decanter_centrifuge', holdingPhosphorusSurplusKgP2o5: 3200 }],
  [BiodiversityHedgerowAction, 'biodiversity', { arableHectares: 120, nonProductiveFlowerStripAndHedgeHa: 5.4, maxDistanceBetweenHabitatsM: 240, plannedPruningMonth: 11, pruningScope: 'light_form_trim' }],
  [FarmSuccessionDscrAction, 'succession-dscr', { annualEbitdaEur: 220_000, annualDebtPrincipalEur: 65_000, totalDebtBalanceEur: 850_000, currentInterestRatePct: 3.8, annualAltenteilAnnuityEur: 24_000, annualFamilyLivingDrawEur: 42_000 }],
  [SoilSensorCalAction, 'soil-sensor-cal', { dielectricPermittivity: 13.5, soilTempC: 14.2, bulkEcDsM: 0.9, texture: 'loam', consecutiveIdenticalReadings: 1 }],
  [PomeFruitStreifAction, 'pome-fruit', { firmnessKgCm2: 7.4, solubleSolidsBrix: 12.6, starchIndex1To10: 5.5, fruitPotassiumMg100g: 115, fruitMagnesiumMg100g: 5.5, fruitCalciumMg100g: 5.8, leafWetnessHours: 6, meanWetTempC: 15 }],
  [SeedPotatoVirusAction, 'seed-potato', { category: 'E', myzusPersicaePerYellowTrap: 3, cumulativeVectorIndex: 22, isolationDistanceToWareMeters: 200, daysUntilHaulmKillDeadline: 10, roguingCompleted: true }],
  [GrainBakingQualityAction, 'grain-quality', { crudeProteinPct: 13.4, hagbergFallingNumberSec: 275, zelenySedimentationMl: 41, hectoliterWeightKgHl: 78.5, moisturePct: 14.2, baseMarketPriceEurPerTonne: 225, tonnes: 180 }],
  [ThermalInversionSprayAction, 'thermal-inversion', { tempAt2mC: 14, tempAt10mC: 13.6, relativeHumidityPct: 65, windSpeedMs: 2.4, dropletSpectrum: 'coarse' }],
  [TileDrainageAction, 'tile-drainage', { ferrousIronMgPerL: 1.2, drainWaterPh: 6.7, measuredOutletFlowLSec: 4.2, expectedDesignFlowLSec: 5, yearsSinceLastJetFlush: 2, waterTableDepthCm: 85, drySpellForecastDays: 5 }],
  [AsparagusRidgeAction, 'asparagus-ridge', { ridgeCoreTempC: 19.5, currentFoilSide: 'black_warming', leafWetnessHours: 4, airTempC: 18, harvestMonth: 5, harvestDay: 15, standAgeYears: 5 }],
  [OilseedRapeAutumnAction, 'oilseed-rape', { leafCount: 9, rootCollarDiameterMm: 9.5, epicotylLengthCm: 1.1, fleaBeetlesPerYellowPan3Weeks: 25, phomaLeafSpotIncidencePct: 6 }],
  [BeeProtectionAction, 'bee-protection', { productBeeClass: 'B1', cropFlowering: false, floweringWeedsPresent: false, aphidHoneydewPresent: false, applicationHourLocal24: 10, tankMixContainsPyrethroid: false, tankMixContainsAzoleFungicide: false, tankMixContainsOtherInsecticide: false, hiveDistanceM: 400 }],
  [SlurryStorageCapacityAction, 'slurry-storage', { monthlySlurryAndWashM3: 220, openLagoonSurfaceSqm: 450, monthlyRainfallMm: 75, totalTankCapacityM3: 1900, freeboardCm: 35, livestockDensityGvPerHa: 2.2, isLandlessHolding: false, tankWallHeightCm: 400 }],
  [CopperFungicideCapAction, 'copper-cap', { crop: 'vineyard', scheme: 'eu_organic', priorSixYearsAppliedKgCuHa: 18, currentYearAppliedKgCuHa: 2.1, plannedNextPassKgCuHa: 0.5, topsoilCopperMgPerKg: 28 }],
  [SiloCo2AerationAction, 'silo-co2', { headspaceCo2Ppm: 480, grainTempC: 18, grainMoisturePct: 14, ambientTempC: 11, ambientRelativeHumidityPct: 62 }],
  [SprayerWashpadAction, 'washpad', { annualRinsateLiters: 4500, substrateVolumeM3: 5.5, substrateMoisturePct: 30, hasRainRoofCover: true, stormDrainIsolated: true, inFieldTripleRinsePerformed: true }],
  [DriftWaterMatrixAction, 'drift-water-matrix', {
    nwConditionCode: 'NW607_1', installedJkiDriftClassPct: 90, labelBaseDistanceM: 20, actualWaterwayDistanceM: 25, permanentGreenStripAlongWater: true,
    slopeTowardWaterPercent: 1, sowingTreatedSeed: false,
  }],
  [DuevRedZoneCheckAction, 'duev-red-zone-check', {
    parcelName: 'North', inNitrateRedZoneSection13a: false, landUse: 'grassland', fertiliserType: 'mineral_or_slurry', applicationDateIso: '2026-04-12T08:00:00Z',
    calculatedNDemandKgHa: 170, plannedTotalNKgHa: 150, parcelOrganicNKgHa: 80, soilFloodedWaterloggedSnowOrFrozen: false, slopeTowardWaterPercent: 1,
    waterwayDistanceM: 30, boundarySpreadingDeviceUsed: true,
  }],
  [IpmComplianceAction, 'ipm-check', {
    parcelName: 'North', targetPestOrWeed: 'Septoria tritici', preventiveCulturalMeasuresDocumented: true, fieldMonitoringCompleted: true,
    economicDamageThresholdExceeded: true, nonChemicalAlternativeEvaluated: true, doseMinimizedOrSpotTreated: true, plannedMoaGroup: 'FRAC 3',
    priorSeasonMoaGroups: ['FRAC 7'], operatorPpeVerified: true, cabCat4FilterRequired: false, reentryNoticePostedForWorkers: true,
  }],
  [MrlResidueCheckAction, 'mrl-residue-check', {
    lotCode: 'WW-04', cropName: 'Winter wheat', activeSubstance: 'tebuconazole', measuredResidueMgPerKg: 0.05, statutoryEuMrlMgPerKg: 0.3,
    substanceAuthorisedForCrop: true, infantOrBabyFoodContract: false, oneStepBackForwardTraceabilityVerified: true,
  }],
  [PflSchGGateAction, 'pflschg-gate', {
    operatorSachkundeId: 'SK-1', lastFortbildungDateIso: '2026-02-10T00:00:00Z', sprayerInspectionExpiresAtIso: '2028-06-30T00:00:00Z',
    applicationPlatform: 'tractor_boom', bvlRegistrationNo: '024120-00', productName: 'Test product', productAuthorisationExpiresAtIso: '2029-12-31T00:00:00Z',
    requiredJkiDriftClassPct: 50, installedJkiDriftClassPct: 90, revokedImmediateBan: false,
    productCarriesNw800DrainageBan: false, productCarriesNgGroundwaterBan: false, requiredWaterwayBufferM: 10, actualWaterwayDistanceM: 25, slopeTowardWaterPercent: 1,
    operatorPpeVerified: true, ipmThresholdVerified: true, nonChemicalAlternativesEvaluated: true, sealedOrNonAgriculturalSurface: false,
    inPflSchAnwVProtectedArea: false, cropEppoCode: 'TRZAW', iacsParcelOrCoords: 'DENILI0412340001',
  }],
  [PppAuthorisationAction, 'ppp-authorisation-check', {
    productName: 'Test product', bvlRegistrationNumber: '024120-00', isParallelImport: false, indicationMatchesCropAndPest: true, authorisationStatus: 'active',
    organicCertifiedParcel: false, plannedApplicationDateIso: '2026-05-04T08:00:00Z',
  }],
  [PppStorageCheckAction, 'ppp-storage-check', {
    lockedSachkundeOnlyAccess: true, originalLabelledContainersOnly: true, separatedFromFoodAndFeed: true, totalLiquidVolumeLiters: 400, largestContainerLiters: 20,
    containmentBundCapacityLiters: 60, inWaterProtectionZone: false, floorDrainsSealedOrAbsent: true, storeTempC: 12, safetyDataSheetsAndInventoryCurrent: true,
    emergencySpillAndEyewashKitReady: true, expiredPastUseUpProductsInActiveStock: 0, fillStationEn1717AirGapVerified: true, emptyContainersTripleRinsedPamira: true,
  }],
  [SubstanceBanCheckAction, 'substance-ban-check', {
    activeSubstance: 'tebuconazole', inWaterOrSpringProtectionArea: false, inCoreNatureProtectedArea: false, ntConditionCode: 'NT101',
    distanceToTerrestrialEdgeStructureM: 30, installedJkiDriftClassPct: 90,
  }],
  [GaecCapAction, 'gaec-cap-check', {
    parcelName: 'North', permanentGrasslandPloughedWithoutPermit: false, peatlandOrWetlandDrainedOrDeepPloughed: false, waterwayBufferStripM: 5,
    erosionClass: 'none', arableWinterSoilCoverPct: 85, consecutiveYearsSameMainCrop: 1, landscapeElementRemovedOrHedgeCutInBreedingBan: false,
  }],
  [PppDisposalAction, 'ppp-disposal-check', {
    bannedOrExpiredUnitsCount: 0, quarantinedSeparatelyFromActiveStock: true, emptyContainersTripleOrPressureRinsed: true,
    emptyContainersDrainedDriedCapsRemoved: true, disposedViaPamiraOrLicensedCollector: true, burnedOrMunicipalWasteUsed: false,
    rinsateHandling: 'closed_phytobac_or_biobed',
  }],
  [SeedBiocontrolAction, 'seed-biocontrol-check', {
    lotOrBatchName: 'LOT-1', isRegulatedPlantMaterial: false, quarantinePestSuspected: false, isFarmSavedSeedNachbau: false, releasesBiologicalControlAgent: false,
  }],
  [WsgProtectionAction, 'wsg-protection-check', {
    parcelName: 'North', wsgZone: 'none', agriculturalActivityPlanned: true, slurryManureOrGrazingPlanned: false,
    pppHasGroundwaterOrWZoneRestriction: false, fieldEdgeManureOrSilageClampPlanned: false,
  }],
]
