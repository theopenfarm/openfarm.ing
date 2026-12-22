import { describe, expect, it } from 'bun:test'
import * as wave6 from '../../app/Actions/Agronomy/Wave6AgronomyAction'
import * as wave7 from '../../app/Actions/Agronomy/Wave7AgronomyAction'
import * as wave8 from '../../app/Actions/Agronomy/Wave8AgronomyAction'
import * as wave9 from '../../app/Actions/Agronomy/Wave9AgronomyAction'
import FieldScienceAction from '../../app/Actions/Agronomy/FieldScienceAction'
import * as spray from '../../app/Actions/Agronomy/SprayComplianceAction'
import * as wave10 from '../../app/Actions/Agronomy/Wave10AgronomyAction'
import * as wave11 from '../../app/Actions/Agronomy/Wave11AgronomyAction'
import * as wave12 from '../../app/Actions/Agronomy/Wave12AgronomyAction'
import { assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { callAction } from '../support/call-action'

type Calculator = Parameters<typeof callAction>[0]

/** Every calculator that needs no sign-in: its path, its action, and a body it can answer. */
const CALCULATORS: [path: string, action: Calculator, body: Record<string, unknown>][] = [
  ['/api/agronomy/resistance-check', wave6.ResistanceCheckAction, { proposedHracGroup: 2, targetWeed: 'blackgrass', seasonYear: 2026, history: [{ seasonYear: 2025, hracGroup: 15 }] }],
  ['/api/agronomy/nutrient-balance', wave6.NutrientBalanceAction, {
    seasonYear: 2026, arableHectares: 100, mineralNitrogenKg: 10_000, organicManureNitrogenKg: 4_000, legumeFixationNitrogenKg: 0, harvestNitrogenOfftakeKg: 11_000,
    mineralP2o5Kg: 2_000, organicP2o5Kg: 1_500, harvestP2o5OfftakeKg: 3_400,
  }],
  ['/api/agronomy/bbch-forecast', wave6.BbchForecastAction, { crop: 'orchard', accumulatedGdd: 260 }],
  ['/api/agronomy/buffer-check', wave6.BufferCheckAction, {
    parcelVertices: [[10, 52.6], [10.002, 52.6], [10.002, 52.602]],
    sensitiveFeatures: [{ kind: 'waterway', geometry: { type: 'LineString', coordinates: [[10, 52.59], [10.002, 52.59]] } }],
  }],
  ['/api/agronomy/gross-margin', wave7.GrossMarginAction, {
    crop: 'Winter wheat', hectares: 100, expectedYieldTonnesHa: 8.2, marketPriceEurPerTonne: 215, seedCostEurHa: 95, blanketFertiliserEurHa: 240,
    blanketPlantProtectionEurHa: 165, blanketMachineryFuelEurHa: 140, targetedAreaShare: 0.25, droneServiceCostEurHa: 28, expectedYieldUpliftPercent: 0,
  }],
  ['/api/agronomy/gap-subsidy', wave7.GapSubsidyAction, { applicationYear: 2026, arableHectares: 100, diverseCropRotationEligible: true }],
  ['/api/agronomy/disease-risk', wave7.DiseaseRiskAction, {
    crop: 'winter_wheat', bbchStage: 65, avgTempC: 19, relativeHumidityPercent: 88, rainfall48hMm: 14, leafWetnessHours48h: 22,
  }],
  ['/api/agronomy/water-balance', wave7.WaterBalanceAction, {
    crop: 'potato', bbchStage: 55, tMinC: 12, tMaxC: 27, effectiveRainfallMm7d: 4, soilAvailableWaterCapacityMm: 120, currentSoilWaterPercentNfk: 54,
  }],
  ['/api/agronomy/soil-lab', wave8.SoilLabAction, { soilTexture: 'loam', ph: 6, p2o5MgPer100g: 14, k2oMgPer100g: 16, mgMgPer100g: 8 }],
  ['/api/agronomy/spectral', wave8.SpectralPassAction, { zones: [{ zoneId: 'Z-1', fieldName: 'North', areaHectares: 18, red: 0.06, redEdge: 0.21, nir: 0.44 }] }],
  ['/api/agronomy/damage-claim', wave8.DamageClaimAction, {
    farmName: 'Hof', fieldName: 'South', crop: 'Maize', cause: 'hail', discoveredAtIso: '2026-06-10T08:00:00Z',
    expectedYieldTonnesHa: 42, marketPriceEurPerTonne: 55, polygons: [{ areaHectares: 2.5, severityPct: 70 }],
  }],
  ['/api/herding/thermal-welfare', wave8.ThermalWelfareAction, { species: 'sheep', ambientTempC: 4, relativeHumidityPct: 80, windSpeedMs: 9, solarLoad: 'shaded' }],
  ['/api/agronomy/seeding-plan', wave9.SeedingPlanAction, {
    crop: 'Winter wheat', fieldHectares: 28, targetPlantsPerM2: 320, thousandGrainWeightG: 46, germinationPercent: 94, purityPercent: 99, fieldEmergenceLossPercent: 10,
  }],
  ['/api/agronomy/tank-mix', wave9.TankMixAction, {
    waterVolumeLHa: 200, waterPh: 7, waterHardnessDh: 10, requiredDriftReductionPct: 90,
    components: [{ productName: 'Glyphosate 360', formulation: 'SL', chemicalFamily: 'glyphosate', ratePerHa: 3, unit: 'L' }],
  }],
  ['/api/agronomy/eudr-carbon', wave9.EudrCarbonAction, {
    farmName: 'Hof', parcels: [{ parcelId: 'P-1', commodity: 'cattle_beef', areaHectares: 35, centroidLat: 48.6, centroidLon: 12.2, landUsePriorTo2020Dec31: 'permanent_grassland' }],
  }],
  ['/api/agronomy/orchard-frost', wave9.OrchardFrostAction, {
    crop: 'apple', hectares: 8, accumulatedChillHoursBelow7C: 840, bloomStage: 'full_bloom', forecastMinTempC: -2.2, inversionTempAt15mC: 1.4, frostDurationHours: 5,
  }],
  ['/api/agronomy/greenhouse-vpd', wave11.GreenhouseVpdAction, { airTempC: 21, leafTempC: 20, relativeHumidityPct: 72, co2Ppm: 650, roofVentOpenPct: 10 }],
  ['/api/agronomy/apiary', wave11.ApiaryPollinatorAction, { hiveCount: 12, naturalMiteDropPerDay: 3, monthNumber: 8, nearbySprayScheduledWithin48h: false }],
  ['/api/agronomy/organic-audit', wave11.OrganicAuditAction, {
    crops: [{ crop: 'Weizen', kind: 'arable', sowingDateIso: '2026-10-05' }], conversionStartIso: '2024-03-01', proposedInputSubstances: ['neem_extract'], conventionalNeighborBufferM: 8, parallelConventionalSameCrop: false,
  }],
  ['/api/agronomy/hofladen-recall', wave11.HofladenRecallAction, {
    mode: 'label', productName: 'Quark', producerName: 'Hof', lotCode: 'Q-1', packedAtIso: '2026-06-10T08:00:00Z', shelfLifeDays: 7, ingredients: ['Milch'], allergens: ['milk'], netWeightGrams: 250,
  }],
  ['/api/agronomy/drainage-nitrate', wave11.DrainageNitrateAction, {
    drainageNitrateMgPerL: 32, autumnResidualNminKgHa: 40, soilMoistureDeficitMm: 20, catchCropEstablished: true, controlledWeirInstalled: false,
  }],
  ['/api/agronomy/parametric-insurance', wave11.ParametricInsuranceAction, {
    policyNumber: 'WIX-99', insuredHectares: 12, sumInsuredEurPerHa: 900, seasonalRainMm: 100, baseline30YrRainMm: 240, floweringHeatDaysAbove32C: 2,
  }],
  ['/api/agronomy/soil-erosion', wave12.SoilErosionAction, { slopePercent: 6, slopeLengthM: 90, tillageMode: 'mulch_till' }],
  ['/api/agronomy/forestry', wave12.ForestryWildfireAction, { hectares: 12, dominantSpecies: 'pine', airTempMaxC: 24, relativeHumidityPct: 45, daysSinceRain: 6 }],
  ['/api/agronomy/viticulture', wave12.ViticultureAction, { mustWeightOechsle: 82, titratableAcidityGL: 8.1, rainfall24hMm: 4, nightMinTempC: 11, leafWetnessHours: 5 }],
  ['/api/agronomy/strip-trial', wave12.StripTrialAction, {
    cropPriceEurPerDt: 22, extraTreatmentCostEurHa: 35, pairs: [{ controlYieldDtHa: 78, treatmentYieldDtHa: 83 }, { controlYieldDtHa: 76, treatmentYieldDtHa: 81.5 }],
  }],
  ['/api/agronomy/fertigation', wave12.FertigationAction, { targetEcMsCm: 2.2, sourceWaterEcMsCm: 0.5, dripLinePh: 5.9, singleStockTankMode: false, salts: ['calcium_nitrate', 'mkp_phosphate'] }],
  ['/api/agronomy/assess', FieldScienceAction, { compaction: { rainfallLast72hMm: 5, topsoilMoisturePercent: 22, clayPercent: 20, machineryAxleLoadTonnes: 6 } }],
  ['/api/agronomy/weather-window', spray.WeatherWindowAction, { airTempC: 18, relativeHumidityPercent: 60 }],
  ['/api/agronomy/mission-split', spray.MissionSplitAction, {
    treatedHectares: 15, applicationRateLPerHa: 20, tankCapacityL: 30, batteryEnduranceMinutes: 18, coverageRateHaPerMin: 0.22, returnMinutes: 2,
  }],
  ['/api/fleet/dock-energy', spray.DockEnergyAction, {
    batteryCapacityWh: 5120, currentSocPercent: 70, solarArrayWattsPeak: 800, expectedSunHoursNext48h: 6, baseLoadWatts: 35, ambientTempC: 8, plannedDroneCharges48h: 4, energyPerDroneChargeWh: 380,
  }],
  ['/api/agronomy/slurry-gate', wave10.SlurrySpreadingAction, {
    dateIso: '2026-04-12T08:00:00Z', landCover: 'permanent_grassland', applicationMethod: 'trailing_shoe', nRateKgHa: 60, soilFrozen: false,
    snowCovered: false, waterlogged: false, slopePercent: 2, distanceToWaterwayM: 25, nitratePollutedArea: false,
  }],
  ['/api/agronomy/crop-rotation', wave10.CropRotationAction, { previousCropsOldestFirst: ['oats', 'maize'], proposedNextCrop: 'winter_barley' }],
  ['/api/agronomy/grain-drying', wave10.GrainDryingAction, { crop: 'wheat', wetTonnes: 80, initialMoisturePct: 18 }],
  ['/api/agronomy/silage-biogas', wave10.SilageBiogasAction, {
    substrate: 'maize_silage', clampWidthM: 10, clampHeightM: 3, clampLengthM: 40, freshMassTonnes: 900, dryMatterPct: 34, dailyFeedOutTonnes: 9, season: 'winter',
  }],
]

describe('agronomy calculators, waves 6 to 12', () => {
  it.each(CALCULATORS)('%s refuses an empty request and answers a complete one', async (path, action, body) => {
    const required = (assessmentRequestSchema(path) as { required?: string[] } | undefined)?.required ?? []
    const empty = await callAction(action, {})
    expect(empty.status).toBe(422)
    expect(empty.body.ok).toBe(false)
    expect(empty.body.missingFields).toEqual(required)
    expect(empty.body.data).toBeUndefined()

    const complete = await callAction(action, body)
    expect([complete.status, complete.body.error]).toEqual([200, undefined])
    expect(complete.body.data).toBeDefined()

    // Each one it calls required is one it cannot answer without.
    for (const key of required)
      expect([key, (await callAction(action, { ...body, [key]: undefined })).status]).toEqual([key, 422])
  })
})

describe('requests that are only half there', () => {
  it('takes no half position or half reading for the spray window', async () => {
    const site = { airTempC: 18, relativeHumidityPercent: 60 }
    expect((await callAction(spray.WeatherWindowAction, { latitude: 48.6, longitude: 12.2 })).status).toBe(200)
    for (const body of [{ latitude: 48.6 }, { ...site, longitude: 12.2 }, { airTempC: 18 }, { latitude: 48.6, longitude: 12.2, relativeHumidityPercent: 60 }])
      expect([body, (await callAction(spray.WeatherWindowAction, body)).status]).toEqual([body, 422])
  })

  it('asks for every bee fact once a bee class is named', async () => {
    const bees = {
      airTempC: 18, relativeHumidityPercent: 60, beeClass: 'B4', cropFloweringOrHoneydew: true, floweringWeedsInField: false, localHour24: 14,
      tankMixContainsPyrethroid: false, tankMixContainsAzoleFungicide: false, tankMixContainsOtherInsecticide: false,
    }
    expect((await callAction(spray.WeatherWindowAction, bees)).body.data.beeProtection.allowed).toBe(true)
    for (const key of ['cropFloweringOrHoneydew', 'floweringWeedsInField', 'localHour24', 'tankMixContainsPyrethroid', 'tankMixContainsAzoleFungicide', 'tankMixContainsOtherInsecticide'])
      expect((await callAction(spray.WeatherWindowAction, { ...bees, [key]: undefined })).body.missingFields).toEqual([key])
  })

  it('refuses a field block with a gap instead of leaving the block out', async () => {
    const compaction = { rainfallLast72hMm: 5, topsoilMoisturePercent: 22, clayPercent: 20, machineryAxleLoadTonnes: 6 }
    const refused = await callAction(FieldScienceAction, { compaction, frost: { airTempAt1_5mC: 1 } })
    expect([refused.status, Object.keys(refused.body.invalidFields)]).toEqual([422, ['frost']])
  })
})
