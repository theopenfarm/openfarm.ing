import { describe, expect, it } from 'bun:test'
import * as wave13 from '../../app/Actions/Agronomy/Wave13AgronomyAction'
import * as wave14 from '../../app/Actions/Agronomy/Wave14AgronomyAction'
import * as wave15 from '../../app/Actions/Agronomy/Wave15AgronomyAction'
import * as wave16 from '../../app/Actions/Agronomy/Wave16AgronomyAction'
import * as wave17 from '../../app/Actions/Agronomy/Wave17AgronomyAction'
import * as wave18 from '../../app/Actions/Agronomy/Wave18AgronomyAction'
import * as wave19 from '../../app/Actions/Agronomy/Wave19AgronomyAction'
import * as wave20 from '../../app/Actions/Agronomy/Wave20AgronomyAction'
import { evaluateBiodiversityHedgerow } from '../../app/Support/agronomy/biodiversity-hedgerow'
import { evaluateCompostAndBiochar } from '../../app/Support/agronomy/compost-biochar'
import { evaluateCsaFarmBox } from '../../app/Support/agronomy/csa-farmbox'
import { evaluateFarmSuccessionDscr } from '../../app/Support/agronomy/farm-succession-dscr'
import { evaluateManureSeparator } from '../../app/Support/agronomy/manure-separator'
import { evaluateMycotoxinGuard } from '../../app/Support/agronomy/mycotoxin-guard'
import { evaluatePlasticsRecycling } from '../../app/Support/agronomy/plastics-recycling'
import { evaluateSeedPassport } from '../../app/Support/agronomy/seed-passport'
import { evaluateSlurryStorageCapacity } from '../../app/Support/agronomy/slurry-storage-capacity'
import { evaluateSoftFruitTunnel } from '../../app/Support/agronomy/soft-fruit-tunnel'
import { evaluateWeedThreshold } from '../../app/Support/agronomy/weed-threshold'
import { evaluateWoodchipBiomass } from '../../app/Support/agronomy/woodchip-biomass'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { callAction } from '../support/call-action'

type Calculator = Parameters<typeof callAction>[0]

/** Every calculator of waves 13 to 20, its path below /api/agronomy and one complete request. */
const CALCULATORS: [Calculator, string, Record<string, unknown>][] = [
  [wave13.SoilCompactionAction, 'soil-compaction', { wheelLoadKn: 42, tirePressureBar: 1.6, tireWidthMm: 650, soilTexture: 'loam', soilMoisturePctFieldCapacity: 78, passesCount: 2 }],
  [wave13.CompostBiocharAction, 'compost-biochar', { carbonPct: 36, nitrogenPct: 1.3, moisturePct: 55, peakCoreTempC: 62, daysAbove55C: 15, daysAbove65C: 2 }],
  [wave13.ColdStorageTuberAction, 'cold-storage', { cropUse: 'processing_chips', stage: 'holding', storeTempC: 8.2, coolingRateCPerDay: 0.3, relativeHumidityPct: 92, co2Ppm: 1800, roofSurfaceTempC: 10.5, daysSinceSproutTreatment: 14 }],
  [wave13.SeedPassportAction, 'seed-passport', { botanicalName: 'Triticum aestivum', memberStateRegistration: 'DE-BY-10428', traceabilityLotCode: 'WW-04', originCountryIso2: 'DE', seedCategory: 'z_saatgut', germinationPct: 94, purityPct: 99, nominalTkwGrams: 46, measuredTkwGrams: 48, targetPlantsPerM2: 320, quarantinePestFlags: [] }],
  [wave13.FloodHydrologyAction, 'flood-hydrology', { catchmentHectares: 85, forecastRainfallMm24h: 48, soilGroup: 'C', antecedentMoisture: 'AMC_II_NORMAL', riverGaugeCm: 410, leveeCrestCm: 500, riverRiseCmPerHour: 6, livestockPresentInFloodplain: true, polderPumpsOnline: 1, polderPumpsRequired: 2 }],
  [wave13.IrrigationSalinityAction, 'irrigation-salinity', { ecwDsPerM: 1.1, naMeqPerL: 5.5, caMeqPerL: 3.2, mgMeqPerL: 1.8, cropThresholdEceDsPerM: 2.5, waterPh: 7.4, ironMgPerL: 0.4, bicarbonateMeqPerL: 2.1, suspendedSolidsMgPerL: 35 }],
  [wave14.DecarbonizationScope3Action, 'decarbonization-scope3', { commodity: 'wheat_tonnes', annualOutputTonnes: 850, dieselLitersPerYear: 28_000, hvo100SharePct: 50, electricTractorKwhPerYear: 12_000, gridEmissionFactorGCo2PerKwh: 180, syntheticNitrogenKgPerYear: 18_000, entericMethaneTonnesCo2e: 0, purchasedFeedScope3TonnesCo2e: 0, processorBonusEurPerTonne: 14 }],
  [wave14.ColdChainReeferAction, 'cold-chain', { product: 'raw_milk', tempSamplesC: [3.8, 4.1, 4.4], sampleIntervalMinutes: 15 }],
  [wave14.MycotoxinGuardAction, 'mycotoxin', { commodity: 'milling_wheat', precedingCropIsMaize: false, noTillResidueOnSurface: false, floweringRainfallMm: 18 }],
  [wave14.WeedThresholdAction, 'weed-threshold', { species: 'blackgrass_alopecurus', weedDensityPlantsPerM2: 28, cropYieldPotentialTonnesPerHa: 8.2, grainPriceEurPerTonne: 225, cropBbchStage: 25, herbicideResistanceSuspected: false, broadcastCostEurPerHa: 78, mechanicalHoeCostEurPerHa: 44, spotSprayCoveragePct: 28 }],
  [wave14.CoverCropBiologyAction, 'cover-crop', { legumeSharePct: 40, biomassDryMatterTonnesPerHa: 4, sowingDateIso: '2026-08-20', terminationDateIso: '2027-02-15', winterMinTempC: -9, frostSensitiveMix: true, earthwormsPerM2: 130, soilOrganicMatterPct: 3.4 }],
  [wave14.GrainHedgingAction, 'grain-hedging', { commodity: 'milling_wheat', expectedHarvestTonnes: 600, alreadyForwardSoldTonnes: 150, proposedNewSaleTonnes: 150, matifFuturesEurPerTonne: 242, regionalBasisEurPerTonne: -12, breakEvenCostEurPerTonne: 198, isPreHarvest: true, initialMarginPct: 12 }],
  [wave15.HopsTrellisAction, 'hops-trellis', { trellisHeightM: 7, canopyWetFromRain: false, forecastGustKmh: 52, anchorCableAgeYears: 8, meanTempC: 19, leafWetnessHours24h: 9, sprayerWindSpeedMs: 2.4, distanceToWaterOrDwellingM: 25 }],
  [wave15.SugarBeetClampAction, 'sugar-beet', { grossBeetTonnes: 680, dirtTarePct: 9, sugarContentPct: 17.8, clampCoreTempC: 6.5, forecastMinAirTempC: -1, daysInClamp: 18, fleeceCoverDeployed: false, cercosporaInfectedLeavesPct: 2, truckPayloadTonnes: 25 }],
  [wave15.RainwaterHarvestAction, 'rainwater-harvest', { roofAreaM2: 1800, roofMaterial: 'metal_or_glass', annualRainfallMm: 760, cisternCapacityM3: 120, currentCisternFillM3: 82, dailyWaterDemandM3: 4.5, potableWaterEurPerM3: 2.4 }],
  [wave15.CsaFarmBoxAction, 'csa-farmbox', { smallBoxSubscribers: 90, familyBoxSubscribers: 65, smallBoxWeightKg: 4.5, familyBoxWeightKg: 8, availableHarvestKg: 1020, smallBoxPriceEur: 22, familyBoxPriceEur: 36, packagingAndDeliveryCostPerBoxEur: 5.5, routeDurationHours: 4.5, coldPackAutonomyHours: 6.5 }],
  [wave15.LandValuationAction, 'land-valuation', { hectares: 18, bodenpunkte: 68, regionalBodenrichtwertEurPerM2: 3.8, hasIrrigationRight: false, hasAgriPvOrWindPotential: false, expectedNetContributionMarginEurPerHa: 1150, askingRentEurPerHa: 490 }],
  [wave16.CtfTramlineAction, 'ctf-tramline', { baseModuleWidthM: 9, combineHeaderWidthM: 9, seedDrillWidthM: 9, sprayerBoomWidthM: 27, tireTrackWidthM: 0.65, arableHectares: 180 }],
  [wave16.BiogasFermenterAction, 'biogas-fermenter', { regime: 'mesophilic', digesterTempC: 40.5, fosMgPerL: 2800, tacMgPerL: 9500, rawBiogasH2sPpm: 650, cleanedBiogasH2sPpm: 80, methanePct: 53, gasholderFillPct: 68 }],
  [wave16.WoodchipBiomassAction, 'woodchip-biomass', { speciesGroup: 'spruce_softwood', moisturePct: 24, ashPct: 0.8, bulkVolumeSrm: 140, pileCoreTempC: 32, heatingOilEurPerLiter: 1.05 }],
  [wave16.FarmVendingAction, 'farm-vending', { chillerTempC: 4, slots: [{ sku: 'EGGS-10', category: 'eggs_produce', stockRemaining: 8, restockThreshold: 3, ageGateEnabled: false }], expectedCashEur: 240, countedCashEur: 238 }],
  [wave16.PlasticsRecyclingAction, 'plastics-recycling', { silageFilmKg: 180, baleNetWrapKg: 45, mulchFilmKg: 60, mulchCertifiedEn17033: false, filmFieldExposureMonths: 6, broomCleanSorted: true }],
  [wave16.CrcfMrvAction, 'crcf-mrv', { practiceType: 'soil_carbon_farming', grossRemovedTonnesCo2e: 160, baselineVerifiedByLabOrModel: true, additionalityProven: true, monitoringCommitmentYears: 10, coBenefitBiodiversityPositive: true, tillageReversalEventDetected: false }],
  [wave17.GypsumLimeAction, 'gypsum-lime', { soilTexture: 'loam', subsoilPh: 5.4, exchangeableSodiumPct: 2.5, caToMgRatio: 6.5, cecMeqPer100g: 16 }],
  [wave17.SoftFruitTunnelAction, 'soft-fruit-tunnel', { crop: 'strawberry', tunnelAreaHectares: 2.5, peakDayTempC: 26, nightRelativeHumidityPct: 84, nightLeafDewHours: 4, expectedFlushKgPerHa: 950, pickerProductivityKgPerHour: 18, shiftHours: 7 }],
  [wave17.ManureSeparatorAction, 'manure-separator', { rawSlurryM3: 2400, rawDryMatterPct: 8.5, rawTotalNKgPerM3: 4.8, rawP2o5KgPerM3: 2.1, separatorType: 'decanter_centrifuge', holdingPhosphorusSurplusKgP2o5: 3200 }],
  [wave17.BiodiversityHedgerowAction, 'biodiversity', { arableHectares: 120, nonProductiveFlowerStripAndHedgeHa: 5.4, maxDistanceBetweenHabitatsM: 240, plannedPruningMonth: 11, pruningScope: 'light_form_trim' }],
  [wave17.FarmSuccessionDscrAction, 'succession-dscr', { annualEbitdaEur: 220_000, annualDebtPrincipalEur: 65_000, totalDebtBalanceEur: 850_000, currentInterestRatePct: 3.8, annualAltenteilAnnuityEur: 24_000, annualFamilyLivingDrawEur: 42_000 }],
  [wave18.SoilSensorCalAction, 'soil-sensor-cal', { dielectricPermittivity: 13.5, soilTempC: 14.2, bulkEcDsM: 0.9, texture: 'loam', consecutiveIdenticalReadings: 1 }],
  [wave18.PomeFruitStreifAction, 'pome-fruit', { firmnessKgCm2: 7.4, solubleSolidsBrix: 12.6, starchIndex1To10: 5.5, fruitPotassiumMg100g: 115, fruitMagnesiumMg100g: 5.5, fruitCalciumMg100g: 5.8, leafWetnessHours: 6, meanWetTempC: 15 }],
  [wave18.SeedPotatoVirusAction, 'seed-potato', { category: 'E', myzusPersicaePerYellowTrap: 3, cumulativeVectorIndex: 22, isolationDistanceToWareMeters: 200, daysUntilHaulmKillDeadline: 10, roguingCompleted: true }],
  [wave18.GrainBakingQualityAction, 'grain-quality', { crudeProteinPct: 13.4, hagbergFallingNumberSec: 275, zelenySedimentationMl: 41, hectoliterWeightKgHl: 78.5, moisturePct: 14.2, baseMarketPriceEurPerTonne: 225, tonnes: 180 }],
  [wave19.ThermalInversionSprayAction, 'thermal-inversion', { tempAt2mC: 14, tempAt10mC: 13.6, relativeHumidityPct: 65, windSpeedMs: 2.4, dropletSpectrum: 'coarse' }],
  [wave19.TileDrainageAction, 'tile-drainage', { ferrousIronMgPerL: 1.2, drainWaterPh: 6.7, measuredOutletFlowLSec: 4.2, expectedDesignFlowLSec: 5, yearsSinceLastJetFlush: 2, waterTableDepthCm: 85, drySpellForecastDays: 5 }],
  [wave19.AsparagusRidgeAction, 'asparagus-ridge', { ridgeCoreTempC: 19.5, currentFoilSide: 'black_warming', leafWetnessHours: 4, airTempC: 18, harvestMonth: 5, harvestDay: 15, standAgeYears: 5 }],
  [wave19.OilseedRapeAutumnAction, 'oilseed-rape', { leafCount: 9, rootCollarDiameterMm: 9.5, epicotylLengthCm: 1.1, fleaBeetlesPerYellowPan3Weeks: 25, phomaLeafSpotIncidencePct: 6 }],
  [wave19.BeeProtectionAction, 'bee-protection', { productBeeClass: 'B1', cropFlowering: false, floweringWeedsPresent: false, aphidHoneydewPresent: false, applicationHourLocal24: 10, tankMixContainsPyrethroid: false, tankMixContainsAzoleFungicide: false, tankMixContainsOtherInsecticide: false }],
  [wave19.SlurryStorageCapacityAction, 'slurry-storage', { monthlySlurryAndWashM3: 220, openLagoonSurfaceSqm: 450, monthlyRainfallMm: 75, totalTankCapacityM3: 1900, freeboardCm: 35, livestockDensityGvPerHa: 2.2, isLandlessHolding: false, tankWallHeightCm: 400 }],
  [wave20.CopperFungicideCapAction, 'copper-cap', { crop: 'vineyard', scheme: 'eu_organic', priorSixYearsAppliedKgCuHa: 18, currentYearAppliedKgCuHa: 2.1, plannedNextPassKgCuHa: 0.5, topsoilCopperMgPerKg: 28 }],
  [wave20.SiloCo2AerationAction, 'silo-co2', { headspaceCo2Ppm: 480, grainTempC: 18, grainMoisturePct: 14, ambientTempC: 11, ambientRelativeHumidityPct: 62 }],
  [wave20.SprayerWashpadAction, 'washpad', { annualRinsateLiters: 4500, substrateVolumeM3: 5.5, substrateMoisturePct: 30, hasRainRoofCover: true, stormDrainIsolated: true, inFieldTripleRinsePerformed: true }],
]

const completeBody = (path: string) => ({ ...CALCULATORS.find(([, name]) => name === path)![2] })

describe('the calculators of waves 13 to 20', () => {
  it('lists every action the wave files export', () => {
    const exported = new Set([wave13, wave14, wave15, wave16, wave17, wave18, wave19, wave20].flatMap(module => Object.values(module)))
    expect(new Set(CALCULATORS.map(([action]) => action as unknown))).toEqual(exported as Set<unknown>)
  })

  it.each(CALCULATORS)('refuses an empty or incomplete request (%#)', async (action, path, body) => {
    const required = Object.keys(body)
    const declared = assessmentRequestSchema(`/api/agronomy/${path}`) as { required: string[] }
    expect(declared.required.toSorted()).toEqual(required.toSorted())

    const empty = await callAction(action, {})
    expect(empty.status).toBe(422)
    expect(empty.body.missingFields.toSorted()).toEqual(required.toSorted())
    expect(empty.body.data).toBeUndefined()

    const complete = await callAction(action, body)
    expect(complete.status).toBe(200)
    expect(complete.body.ok).toBe(true)
  })

  it('refuses a value it cannot read instead of judging it', async () => {
    const vague = await callAction(wave19.BeeProtectionAction, { ...completeBody('bee-protection'), cropFlowering: 'unknown' })
    expect(vague.status).toBe(422)
    expect(vague.body.invalidFields).toEqual({ cropFlowering: 'true or false' })
    const quoted = await callAction(wave14.ColdChainReeferAction, { ...completeBody('cold-chain'), tempSamplesC: [4, null, 5] })
    expect(quoted.status).toBe(422)
  })
})

describe('B1 products near bees', () => {
  it('needs all three places bees could be, and blocks when any of them holds', async () => {
    for (const flag of ['cropFlowering', 'floweringWeedsPresent', 'aphidHoneydewPresent']) {
      const { [flag]: _left, ...without } = completeBody('bee-protection')
      const refused = await callAction(wave19.BeeProtectionAction, without)
      expect([refused.status, refused.body.missingFields]).toEqual([422, [flag]])
      const blocked = await callAction(wave19.BeeProtectionAction, { ...without, [flag]: true })
      expect(blocked.body.data.applicationPermitted).toBe(false)
    }
  })
})

describe('grain that nobody tested', () => {
  const lot = { commodity: 'milling_wheat' as const, precedingCropIsMaize: true, noTillResidueOnSurface: true, floweringRainfallMm: 40 }
  const clean = { measuredDonUgPerKg: 200, measuredZeaUgPerKg: 20, measuredOtaUgPerKg: 1, ergotSclerotiaGramsPerKg: 0 }

  it('is held and sampled, never cleared', () => {
    const untested = evaluateMycotoxinGuard(lot)
    expect(untested.fusariumPreHarvestRisk).toBe('high')
    expect(untested.eu2023915Compliant).toBeNull()
    expect(untested.siloAction).toBe('hold_and_sample')
    expect(untested.missingAssays).toEqual(['DON', 'ZEA', 'OTA', 'Ergot'])
  })

  it('is cleared only once every contaminant is measured, and refused on one bad value', () => {
    const { measuredOtaUgPerKg: _left, ...threeOfFour } = clean
    expect(evaluateMycotoxinGuard({ ...lot, ...threeOfFour }).siloAction).toBe('hold_and_sample')
    expect(evaluateMycotoxinGuard({ ...lot, ...clean })).toMatchObject({ eu2023915Compliant: true, siloAction: 'accept_food_grade', missingAssays: [] })
    expect(evaluateMycotoxinGuard({ ...lot, measuredDonUgPerKg: 5000 })).toMatchObject({ eu2023915Compliant: false, siloAction: 'divert_feed_or_reject' })
  })
})

describe('missing measurements do not become advice', () => {
  const tunnel = { crop: 'strawberry' as const, tunnelAreaHectares: 2, peakDayTempC: 26, nightRelativeHumidityPct: 84, nightLeafDewHours: 4, expectedFlushKgPerHa: 900, pickerProductivityKgPerHour: 18, shiftHours: 7 }
  const slurry = { rawSlurryM3: 1000, rawDryMatterPct: 8, rawTotalNKgPerM3: 4, rawP2o5KgPerM3: 2, separatorType: 'screw_press' as const, holdingPhosphorusSurplusKgP2o5: 500 }

  it.each(['tunnelAreaHectares', 'peakDayTempC', 'nightRelativeHumidityPct', 'nightLeafDewHours', 'expectedFlushKgPerHa', 'shiftHours'])('refuses a tunnel without a readable %s', (field) => {
    expect(() => evaluateSoftFruitTunnel({ ...tunnel, [field]: Number.NaN })).toThrow(RangeError)
  })

  it.each(['rawSlurryM3', 'rawDryMatterPct', 'rawTotalNKgPerM3', 'rawP2o5KgPerM3', 'holdingPhosphorusSurplusKgP2o5'])('refuses slurry without a readable %s', (field) => {
    expect(() => evaluateManureSeparator({ ...slurry, [field]: Number.NaN })).toThrow(RangeError)
  })

  it('counts pickers from the picking rate and shift it was given', () => {
    // 1,800 kg at 2 kg/h over a 1-hour shift.
    expect(evaluateSoftFruitTunnel({ ...tunnel, pickerProductivityKgPerHour: 2, shiftHours: 1 }).requiredPickers).toBe(900)
  })

  it('has nothing to export when there is no phosphorus surplus', () => {
    expect(evaluateManureSeparator({ ...slurry, holdingPhosphorusSurplusKgP2o5: 0 }).phosphorusExportCoveragePct).toBe(100)
  })

  it('does not call an unreadable weed count or farm box week fine', () => {
    expect(() => evaluateWeedThreshold({ species: 'wild_oat', weedDensityPlantsPerM2: Number.NaN, cropYieldPotentialTonnesPerHa: 8, grainPriceEurPerTonne: 200, cropBbchStage: 25, herbicideResistanceSuspected: false, broadcastCostEurPerHa: 78, mechanicalHoeCostEurPerHa: 44, spotSprayCoveragePct: 28 })).toThrow(RangeError)
    expect(() => evaluateCsaFarmBox({ smallBoxSubscribers: 10, familyBoxSubscribers: 5, smallBoxWeightKg: Number.NaN, familyBoxWeightKg: 8, availableHarvestKg: 100, smallBoxPriceEur: 22, familyBoxPriceEur: 36, packagingAndDeliveryCostPerBoxEur: 5, routeDurationHours: 3, coldPackAutonomyHours: 6 })).toThrow(RangeError)
  })

  it('credits no durable carbon for biochar without its lab values', () => {
    const batch = { carbonPct: 36, nitrogenPct: 1.3, moisturePct: 55, peakCoreTempC: 62, daysAbove55C: 15, daysAbove65C: 2, biocharDryTonnes: 10 }
    expect(evaluateCompostAndBiochar(batch).biocharEbcEligible).toBe(false)
    expect(evaluateCompostAndBiochar({ ...batch, biocharOrganicCarbonPct: 80 }).biocharEbcEligible).toBe(false)
    expect(evaluateCompostAndBiochar({ ...batch, biocharOrganicCarbonPct: 80, biocharHToCorgMolarRatio: 0.4 }).biocharEbcEligible).toBe(true)
  })

  it('holds a seed lot for any quarantine finding, however short its name', () => {
    const lot = { botanicalName: 'Solanum tuberosum', memberStateRegistration: 'DE-BY-10428', traceabilityLotCode: 'P-1', originCountryIso2: 'DE', seedCategory: 'z_saatgut' as const, germinationPct: 94, purityPct: 99, nominalTkwGrams: 46, measuredTkwGrams: 46, targetPlantsPerM2: 320 }
    expect(evaluateSeedPassport({ ...lot, quarantinePestFlags: [] }).quarantineClear).toBe(true)
    expect(evaluateSeedPassport({ ...lot, quarantinePestFlags: ['Cs'] }).quarantineClear).toBe(false)
    expect(evaluateSeedPassport({ ...lot, quarantinePestFlags: undefined as unknown as string[] }).quarantineClear).toBe(false)
  })
})

describe('raw figures decide, rounded ones are shown', () => {
  it('keeps a habitat share of 0.996 % below the 1 % rule it is shown as', () => {
    const share = evaluateBiodiversityHedgerow({ arableHectares: 1000, nonProductiveFlowerStripAndHedgeHa: 9.96, maxDistanceBetweenHabitatsM: 100, plannedPruningMonth: 11, pruningScope: 'light_form_trim' })
    expect(share.nonProductiveSharePct).toBe(1)
    expect(share.capOz1aEligible).toBe(false)
  })

  it('keeps 49.6 kg of film below the 50 kg collection minimum', () => {
    const load = evaluatePlasticsRecycling({ silageFilmKg: 49.6, baleNetWrapKg: 0, mulchFilmKg: 0, mulchCertifiedEn17033: true, filmFieldExposureMonths: 1, broomCleanSorted: true })
    expect(load.totalRecyclableKg).toBe(50)
    expect(load.erdeCollectionEligible).toBe(false)
  })

  it('reports a storage gap too small to show in the figure', () => {
    // 100 m3 a month for 6 months needs 600 m3; the tank holds 599.98 above its 20 cm of 400 cm.
    const store = evaluateSlurryStorageCapacity({ holdingName: '', monthlySlurryAndWashM3: 100, openLagoonSurfaceSqm: 0, monthlyRainfallMm: 0, totalTankCapacityM3: 599.98 / 0.95, freeboardCm: 20, livestockDensityGvPerHa: 1, isLandlessHolding: false, tankWallHeightCm: 400 })
    expect(store.deficitM3).toBe(0)
    expect(store.dueVCompliant).toBe(false)
  })

  it('counts all of a deep freeboard as lost volume', () => {
    const store = evaluateSlurryStorageCapacity({ holdingName: '', monthlySlurryAndWashM3: 100, openLagoonSurfaceSqm: 0, monthlyRainfallMm: 0, totalTankCapacityM3: 1000, freeboardCm: 100, livestockDensityGvPerHa: 1, isLandlessHolding: false, tankWallHeightCm: 200 })
    expect(store.usableCapacityM3).toBe(500)
  })

  it('judges a debt service cover of 1.247 as below 1.25', () => {
    const cover = evaluateFarmSuccessionDscr({ annualEbitdaEur: 124_700, annualDebtPrincipalEur: 100_000, totalDebtBalanceEur: 0, currentInterestRatePct: 0, annualAltenteilAnnuityEur: 0, annualFamilyLivingDrawEur: 0 })
    expect(cover.baselineDscr).toBe(1.25)
    expect(cover.altenteilSustainable).toBe(false)
  })

  it('does not give soaked wood chips the heat of drier ones', () => {
    const chips = (moisturePct: number) => evaluateWoodchipBiomass({ speciesGroup: 'spruce_softwood', moisturePct, ashPct: 0.8, bulkVolumeSrm: 100, pileCoreTempC: 20, heatingOilEurPerLiter: 1 })
    expect(chips(80).lowerHeatingValueKwhPerKg).toBeLessThan(chips(65).lowerHeatingValueKwhPerKg)
  })
})
