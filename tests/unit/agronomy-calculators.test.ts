import { describe, expect, it } from 'bun:test'
import { BeeProtectionAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { ColdChainReeferAction } from '../../app/Actions/Agronomy/StorageActions'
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
import { assessmentPaths, assessmentRequestSchema } from '../../app/Support/assessment-schemas'
import { AGRONOMY_CALCULATORS, OPEN_CALCULATORS } from '../support/calculator-requests'
import { callAction } from '../support/call-action'


const completeBody = (path: string) => ({ ...AGRONOMY_CALCULATORS.find(([, name]) => name === path)![2] })

describe('every agronomy calculator', () => {
  it('has a complete request on file for each declared endpoint', () => {
    const covered = new Set([...OPEN_CALCULATORS.map(([path]) => path), ...AGRONOMY_CALCULATORS.map(([, name]) => `/api/agronomy/${name}`)])
    expect(assessmentPaths().filter(path => path.startsWith('/api/agronomy/') && !covered.has(path))).toEqual([])
  })

  it.each(AGRONOMY_CALCULATORS)('refuses an empty or incomplete request (%#)', async (action, path, body) => {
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
    const vague = await callAction(BeeProtectionAction, { ...completeBody('bee-protection'), cropFlowering: 'unknown' })
    expect(vague.status).toBe(422)
    expect(vague.body.invalidFields).toEqual({ cropFlowering: 'true or false' })
    const quoted = await callAction(ColdChainReeferAction, { ...completeBody('cold-chain'), tempSamplesC: [4, null, 5] })
    expect(quoted.status).toBe(422)
  })
})

describe('B1 products near bees', () => {
  it('needs all three places bees could be, and blocks when any of them holds', async () => {
    for (const flag of ['cropFlowering', 'floweringWeedsPresent', 'aphidHoneydewPresent']) {
      const { [flag]: _left, ...without } = completeBody('bee-protection')
      const refused = await callAction(BeeProtectionAction, without)
      expect([refused.status, refused.body.missingFields]).toEqual([422, [flag]])
      const blocked = await callAction(BeeProtectionAction, { ...without, [flag]: true })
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
