import { describe, expect, it } from 'bun:test'
import { evaluateBiodiversityHedgerow } from '../../app/Support/agronomy/biodiversity-hedgerow'
import { evaluateColdStorageTuber } from '../../app/Support/agronomy/cold-storage-tuber'
import { evaluateCropRotation } from '../../app/Support/agronomy/crop-rotation'
import { buildEudrAndCarbonDds, type EudrParcelInput } from '../../app/Support/agronomy/eudr-carbon'
import { evaluateOrchardFrostPlan } from '../../app/Support/agronomy/orchard-frost'
import { computeVariableSeedingPlan } from '../../app/Support/agronomy/seeding-rate'
import { evaluateTankMixPlan, type TankMixComponent } from '../../app/Support/agronomy/tank-mix'
import { evaluateApiaryAndPollinators } from '../../app/Support/agronomy/apiary-pollinator'
import { evaluateDrainageNitrate } from '../../app/Support/agronomy/drainage-nitrate'
import { analyzeRecurringHotspots, assessFrostInversionRisk, assessSoilTrafficability, computeCarbonMrvSummary, computeCropWaterStress } from '../../app/Support/agronomy/field-science'
import { planMultiSortieMission } from '../../app/Support/agronomy/mission-planner'
import { forecastDockEnergyAutonomy } from '../../app/Support/fleet/dock-energy'
import { evaluateFertigationMix } from '../../app/Support/agronomy/fertigation'
import { evaluateForestryAndWildfire } from '../../app/Support/agronomy/forestry-wildfire'
import { evaluateSoilErosion } from '../../app/Support/agronomy/soil-erosion'
import { analyzeStripTrial } from '../../app/Support/agronomy/strip-trial'
import { evaluateViticultureStatus } from '../../app/Support/agronomy/viticulture'
import { evaluateGreenhouseClimate } from '../../app/Support/agronomy/greenhouse-vpd'
import { readIngredient } from '../../app/Support/agronomy/allergen-words'
import { buildHofladenLmivLabel } from '../../app/Support/agronomy/hofladen-recall'
import { evaluateOrganicCertificationAudit } from '../../app/Support/agronomy/organic-audit'
import { evaluateParametricInsurance } from '../../app/Support/agronomy/parametric-insurance'
import { evaluateCropDiseaseRisk } from '../../app/Support/agronomy/disease-models'
import { computeSoilWaterBalance, extraterrestrialRadiation } from '../../app/Support/agronomy/evapotranspiration'
import { buildGroundedFarmBriefing } from '../../app/Support/agronomy/farm-copilot'
import { estimateGapEcoSchemeSubsidies, latestEcoSchemeYear } from '../../app/Support/agronomy/gap-subsidy'
import { calculateGrainDrying } from '../../app/Support/agronomy/grain-drying'
import { evaluateSoilLabReport } from '../../app/Support/agronomy/soil-lab'
import { evaluateSpectralPass, evaluateSpectralZone } from '../../app/Support/agronomy/spectral-indices'
import { envelopeFor } from '../../app/Support/herding/envelope'
import { evaluateLivestockThermalWelfare } from '../../app/Support/herding/thermal-welfare'
import { computeFieldGrossMargin } from '../../app/Support/agronomy/gross-margin'
import { computeNutrientBalance } from '../../app/Support/agronomy/nutrient-balance'
import { evaluateHerbicideResistanceRisk } from '../../app/Support/agronomy/resistance-guard'
import { evaluateSilageAndBiogas } from '../../app/Support/agronomy/silage-biogas'
import { calcCerealEmcWetBasisPct } from '../../app/Support/agronomy/silo-co2-aeration'
import { evaluateDriftBufferZones } from '../../app/Support/geospatial/buffer-zones'

describe('crop rotation', () => {
  const rotation = (previousCropsOldestFirst: Parameters<typeof evaluateCropRotation>[0]['previousCropsOldestFirst'], proposedNextCrop: Parameters<typeof evaluateCropRotation>[0]['proposedNextCrop'], catchCropGrownBetween?: boolean) =>
    evaluateCropRotation({ fieldName: 'West', previousCropsOldestFirst, proposedNextCrop, catchCropGrownBetween })

  it('does not call a field without history compliant or healthy', () => {
    for (const history of [[], ['maize']] as const) {
      const verdict = rotation([...history], 'oilseed_rape')
      expect(verdict.gaec7Compliant).toBeNull()
      expect(verdict.phytosanitaryStatus).toBe('not_assessed')
      expect(verdict.recommendedAlternatives).toEqual([])
    }
    // Two years decide GLOEZ 7, but not a four-year break.
    expect(rotation(['oats', 'maize'], 'potato')).toMatchObject({ gaec7Compliant: true, phytosanitaryStatus: 'not_assessed' })
    // A break already broken is known however short the history is.
    expect(rotation(['potato'], 'potato').phytosanitaryStatus).toBe('violation_break_interval')
  })

  it('judges GLOEZ 7 as far as one field can', () => {
    expect(rotation(['oats', 'potato', 'maize'], 'winter_barley')).toMatchObject({ gaec7Compliant: true, phytosanitaryStatus: 'healthy' })
    expect(rotation(['maize', 'maize'], 'maize', true).gaec7Compliant).toBe(false)
    expect(rotation(['oats', 'maize'], 'maize', true).gaec7Compliant).toBe(true)
    // Without a catch crop it depends on the rest of the holding's arable land.
    const repeat = rotation(['oats', 'maize'], 'maize')
    expect(repeat.gaec7Compliant).toBeNull()
    expect(repeat.phytosanitaryStatus).toBe('caution')
    expect(repeat.warnings.join(' ')).toContain('33 %')
  })
})

describe('grain drying', () => {
  const wheat = { crop: 'wheat', wetTonnes: 100, initialMoisturePct: 18 } as const

  it('does not invent the weather or the energy price', () => {
    const verdict = calculateGrainDrying(wheat)
    expect(verdict.dryTonnes).toBe(95.35)
    expect(verdict.targetMoisturePct).toBe(14)
    expect(verdict).toMatchObject({ estimatedDryingCostEur: null, ambientEquilibriumMoisturePct: null, ambientAerationSafe: null })
    expect(calculateGrainDrying({ ...wheat, energyPriceEurPerKwh: 0.1 }).estimatedDryingCostEur).toBeGreaterThan(600)
    expect(calculateGrainDrying({ ...wheat, crop: 'rice' as 'wheat' })).toMatchObject({ dryTonnes: null, estimatedThermalKwh: null })
  })

  it('reads wheat moisture from the same model as the silo aeration check', () => {
    for (const [ambientTempC, ambientRhPct] of [[5, 70], [20, 60], [30, 45]] as const) {
      const verdict = calculateGrainDrying({ ...wheat, ambientTempC, ambientRhPct })
      expect(verdict.ambientEquilibriumMoisturePct).toBeCloseTo(calcCerealEmcWetBasisPct(ambientTempC, ambientRhPct), 1)
      expect(verdict.ambientAerationSafe).toBe(true)
    }
    expect(calculateGrainDrying({ ...wheat, ambientTempC: 12, ambientRhPct: 80 }).ambientAerationSafe).toBe(false)
  })
})

describe('silage clamp', () => {
  it('compares the raw density and advance with the targets', () => {
    // 219.6 kg/m3 used to round up to the 220 target; 2.496 m/week to 2.5.
    const verdict = evaluateSilageAndBiogas({
      substrate: 'maize_silage', clampWidthM: 10, clampHeightM: 1, clampLengthM: 100, freshMassTonnes: 627.43, dryMatterPct: 35, dailyFeedOutTonnes: 2.2373, season: 'summer',
    })
    expect(verdict).toMatchObject({ compactionStatus: 'undercompacted_heating_risk', aerobicSpoilageRisk: 'high_increase_feedout' })
  })
})

describe('nutrient balance', () => {
  const year = {
    farmName: 'Hof', seasonYear: 2026, arableHectares: 100, mineralNitrogenKg: 12_000, organicManureNitrogenKg: 17_004, legumeFixationNitrogenKg: 0,
    harvestNitrogenOfftakeKg: 9_000, mineralP2o5Kg: 0, organicP2o5Kg: 0, harvestP2o5OfftakeKg: 0,
  }

  it('compares the raw organic nitrogen with the ceiling', () => {
    // 170.04 kg/ha used to round to 170.0 and pass.
    expect(computeNutrientBalance(year)).toMatchObject({ organicNPerHa: 170, organicManureCompliant: false })
    expect(computeNutrientBalance({ ...year, organicManureNitrogenKg: 17_000 }).organicManureCompliant).toBe(true)
  })

  it('averages three years only when it has three, and claims no compliance with a repealed rule', () => {
    expect(computeNutrientBalance({ ...year, priorTwoYearsNitrogenBalanceKgHa: [60] }).threeYearNitrogenBalanceKgHa).toBeNull()
    const three = computeNutrientBalance({ ...year, priorTwoYearsNitrogenBalanceKgHa: [180, 190] })
    expect(three.threeYearNitrogenBalanceKgHa).toBe(190)
    expect(three.advisories.join(' ')).toContain('Not a legal limit any more')
    expect(JSON.stringify(Object.keys(three))).not.toMatch(/stoffbil/i)
    expect(() => computeNutrientBalance({ ...year, harvestNitrogenOfftakeKg: Number.NaN })).toThrow(RangeError)
  })
})

describe('herbicide resistance', () => {
  it('is not assessed without any record of the parcel', () => {
    const plan = { parcelName: 'Ost', proposedHracGroup: '1', targetWeed: 'blackgrass', seasonYear: 2026 }
    expect(evaluateHerbicideResistanceRisk({ ...plan, history: [] }).riskLevel).toBe('not_assessed')
    expect(evaluateHerbicideResistanceRisk({ ...plan, history: [{ seasonYear: 2025, hracGroup: '15' }] }).riskLevel).toBe('low')
  })
})

describe('spray drift buffers', () => {
  const field: [number, number][] = [[10, 52.6], [10.002, 52.6], [10.002, 52.602], [10, 52.602]]
  const stream = (coordinates: [number, number][]) => ({ label: 'Bach', kind: 'waterway', geometry: { type: 'LineString', coordinates } }) as const

  it('checks the parcel first, and assesses nothing without features', () => {
    expect(evaluateDriftBufferZones([], [])).toMatchObject({ compliant: false, minimumDistanceMeters: null })
    expect(evaluateDriftBufferZones([[10, 95]], [])).toMatchObject({ compliant: false })
    const none = evaluateDriftBufferZones(field, [])
    expect(none).toMatchObject({ compliant: null, minimumDistanceMeters: null, recommendedNozzleDriftReductionPercent: null })
    expect(none.notAssessed).toHaveLength(1)
  })

  it('is compliant only when the whole shape was measured', () => {
    expect(evaluateDriftBufferZones(field, [stream([[10, 52.59], [10.002, 52.59]])]).compliant).toBe(true)
    // One point says little about where the stream runs next to the field.
    expect(evaluateDriftBufferZones(field, [{ label: 'Bach', kind: 'waterway', coordinates: [10, 52.59] }]).compliant).toBeNull()
    expect(evaluateDriftBufferZones(field, [{ label: 'Bach', kind: 'waterway', coordinates: [10, 52.59999] }]).compliant).toBe(false)
    expect(evaluateDriftBufferZones(field.slice(0, 1), [stream([[10, 52.59], [10.002, 52.59]])]).compliant).toBeNull()
    expect(evaluateDriftBufferZones(field, [{ label: 'Bach', kind: 'waterway' }]).compliant).toBe(false)
  })
})

describe('eco-scheme payments', () => {
  const estimate = (change: Partial<Parameters<typeof estimateGapEcoSchemeSubsidies>[0]>) =>
    estimateGapEcoSchemeSubsidies({ farmName: 'Hof', applicationYear: 2026, arableHectares: 100, ...change })
  const paid = (change: Parameters<typeof estimate>[0]) => estimate(change).totalEstimatedAnnualEur

  it('pays each year at its own announced amounts and refuses a year without any', () => {
    const measures = { agroforestryHectares: 1, extensiveGrasslandHectares: 1 }
    expect([2023, 2024, 2025, 2026].map(applicationYear => paid({ applicationYear, ...measures }))).toEqual([78 + 150, 217 + 109, 300, 700])
    expect(estimate(measures)).toMatchObject({ applicationYear: 2026, rateStatus: 'final', rateSource: 'BAnz AT 09.12.2026 B2' })
    expect(() => estimate({ applicationYear: 2027 })).toThrow(RangeError)
    expect([latestEcoSchemeYear(2025), latestEcoSchemeYear(2027)]).toEqual([2025, 2026])
  })

  it('pays fallow by share, up to 8 % or one hectare', () => {
    expect(paid({ nonProductiveStripHectares: 4 })).toBe(1300 + 500 + 2 * 300)
    expect(paid({ nonProductiveStripHectares: 20 })).toBe(1300 + 500 + 6 * 300)
    // 11 ha of arable land: one hectare is more than 8 %, and is still paid, at the first amount.
    expect(paid({ arableHectares: 11, nonProductiveStripHectares: 1.5 })).toBe(1300)
    expect(paid({ arableHectares: 10, nonProductiveStripHectares: 1 })).toBe(Math.round(0.1 * 1300 + 0.1 * 500 + 0.6 * 300))
    expect(paid({ nonProductiveStripHectares: 0.09 })).toBe(0)
  })

  it('leaves fallow out of the other arable measures', () => {
    expect(paid({ nonProductiveStripHectares: 4, diverseCropRotationEligible: true })).toBe(2400 + 96 * 60)
    expect(paid({ chemicalFreeArableHectares: 90, chemicalFreeFodderHectares: 20 })).toBe(90 * 150 + 10 * 50)
  })

  it('gives the hedgerow check the same answer on ÖR 1a', () => {
    const hedge = (arableHectares: number, nonProductiveFlowerStripAndHedgeHa: number) => evaluateBiodiversityHedgerow({
      arableHectares, nonProductiveFlowerStripAndHedgeHa, maxDistanceBetweenHabitatsM: 100, plannedPruningMonth: 11, pruningScope: 'light_form_trim',
    }).capOz1aEligible
    for (const [arable, fallow] of [[100, 0.5], [100, 0.05], [100, 0], [100, 12], [9, 0.3]] as const)
      expect([arable, fallow, hedge(arable, fallow)]).toEqual([arable, fallow, paid({ arableHectares: arable, nonProductiveStripHectares: fallow }) > 0])
    // Half a percent is paid: there is no minimum share.
    expect(hedge(100, 0.5)).toBe(true)
  })
})

describe('gross margin', () => {
  it('refuses to assume the gain it is asked for', () => {
    const costs = {
      crop: 'Wheat', hectares: 10, expectedYieldTonnesHa: 8, marketPriceEurPerTonne: 200, seedCostEurHa: 90, blanketFertiliserEurHa: 0,
      blanketPlantProtectionEurHa: 100, blanketMachineryFuelEurHa: 0, targetedAreaShare: 0.5, droneServiceCostEurHa: 20, expectedYieldUpliftPercent: 0,
    }
    expect(computeFieldGrossMargin(costs).marginGainEurHa).toBe(30)
    for (const key of ['targetedAreaShare', 'droneServiceCostEurHa', 'expectedYieldUpliftPercent', 'marketPriceEurPerTonne', 'hectares'])
      expect(() => computeFieldGrossMargin({ ...costs, [key]: undefined })).toThrow(RangeError)
  })
})

describe('disease and soil water', () => {
  const potato = { crop: 'potato', bbchStage: 55, tMinC: 12, tMaxC: 27, effectiveRainfallMm7d: 4, soilAvailableWaterCapacityMm: 120, currentSoilWaterPercentNfk: 54 } as const

  it('says an unreadable reading was not assessed, rather than scoring it', () => {
    const wheat = { crop: 'winter_wheat', bbchStage: 65, avgTempC: Number.NaN, relativeHumidityPercent: 80, rainfall48hMm: 0, leafWetnessHours48h: 0 } as const
    expect(evaluateCropDiseaseRisk(wheat)).toMatchObject({ overallRisk: 'not_assessed', pathogens: [] })
    expect(computeSoilWaterBalance({ ...potato, currentSoilWaterPercentNfk: 540 })).toMatchObject({ projectedNfkPercent: null, recommendedIrrigationMm: null })
    // The morning briefing passes that on instead of calling it low.
    const { items } = buildGroundedFarmBriefing({
      farmId: 1, farmName: 'Hof', ambientTempC: 18, relativeHumidityPct: 80, rainfall48hMm: 2, leafWetnessHours48h: 4, ...potato, bbchStage: 140, currentSoilWaterPercentNfk: 540,
    })
    const headlines = items.filter(item => ['disease_risk', 'irrigation'].includes(item.category)).map(item => [item.severity, item.headline.includes('not assessed')])
    expect(headlines).toEqual([['advisory', true], ['advisory', true]])
  })

  it('works out the sun for the day and place', () => {
    // FAO-56 example 8: 3 September at 20 degrees south, 32.2 MJ, which is 13.1 mm.
    expect(extraterrestrialRadiation('2026-09-03', -20)!).toBeCloseTo(13.1, 1)
    const at = (dateIso: string) => computeSoilWaterBalance({ ...potato, dateIso, latitude: 52 })
    const [june, october] = [at('2026-06-21'), at('2026-10-28')]
    expect(june.radiationSource).toBe('date_and_latitude')
    expect(june.et0MmPerDay!).toBeCloseTo(computeSoilWaterBalance(potato).et0MmPerDay!, 0)
    expect(october.et0MmPerDay!).toBeLessThan(june.et0MmPerDay! / 2)
    expect(october.advisory).not.toContain('midsummer')
    expect(computeSoilWaterBalance(potato).advisory).toContain('midsummer')
    expect(at('not a day').et0MmPerDay).toBeNull()
    expect(extraterrestrialRadiation('2026-12-21', 80)).toBe(0)
  })

  it('works out the water demand for midsummer when the radiation is not given', () => {
    const assumed = computeSoilWaterBalance(potato)
    expect(assumed.radiationSource).toBe('midsummer_maximum')
    for (const extraterrestrialRadiationMmDay of [8, 14.5, 17]) {
      const given = computeSoilWaterBalance({ ...potato, extraterrestrialRadiationMmDay })
      expect(given.radiationSource).toBe('input')
      expect(given.et0MmPerDay!).toBeLessThanOrEqual(assumed.et0MmPerDay!)
    }
  })

  it('takes a shallow soil as shallow', () => {
    // 20 mm used to be raised to 30, which hid a third of the drought.
    const shallow = computeSoilWaterBalance({ ...potato, soilAvailableWaterCapacityMm: 20, currentSoilWaterPercentNfk: 100, effectiveRainfallMm7d: 25 })
    const deeper = computeSoilWaterBalance({ ...potato, soilAvailableWaterCapacityMm: 30, currentSoilWaterPercentNfk: 100, effectiveRainfallMm7d: 25 })
    expect(shallow.projectedNfkPercent!).toBeLessThan(deeper.projectedNfkPercent!)
  })
})

describe('soil laboratory', () => {
  const report = { soilTexture: 'loam', ph: 6, p2o5MgPer100g: 14, k2oMgPer100g: 16, mgMgPer100g: 8 } as const

  it('gives no dose for a value it cannot read', () => {
    const unread = evaluateSoilLabReport({ ...report, ph: Number.NaN, p2o5MgPer100g: Number.NaN, mgMgPer100g: undefined as never, expectedRemovalP2o5KgHa: 65, expectedRemovalK2oKgHa: 90 })
    expect(unread).toMatchObject({
      phDeficit: null, caoLimeKgHa: null, limingAction: 'not_assessed',
      classes: { p2o5: null, k2o: 'C', mg: null }, recommendedKgHa: { p2o5: null, k2o: 90, mgo: null },
    })
    expect(() => evaluateSoilLabReport({ ...report, soilTexture: 'gravel' as never })).toThrow(RangeError)
  })

  it('gives a phosphate and potash dose only from the crop removal it was told', () => {
    expect(evaluateSoilLabReport(report).recommendedKgHa).toEqual({ p2o5: null, k2o: null, mgo: 25 })
    expect(evaluateSoilLabReport({ ...report, expectedRemovalP2o5KgHa: 40, expectedRemovalK2oKgHa: 60 }).recommendedKgHa).toEqual({ p2o5: 40, k2o: 60, mgo: 25 })
    // Class E needs none, whatever the crop takes.
    expect(evaluateSoilLabReport({ ...report, p2o5MgPer100g: 36 }).recommendedKgHa.p2o5).toBe(0)
  })

  it('reads a deficit of exactly 0.4 as urgent', () => {
    expect(evaluateSoilLabReport({ ...report, ph: 6.2 }).limingAction).toBe('buildup_urgent')
    expect(evaluateSoilLabReport({ ...report, ph: 6.204 }).limingAction).toBe('maintenance')
  })
})

describe('satellite bands', () => {
  const zone = { zoneId: 'Z', fieldName: 'North', areaHectares: 18, red: 0.04, redEdge: 0.2, nir: 0.46 }

  it('never derives a band that was not measured from another one', () => {
    expect(evaluateSpectralZone(zone)).toMatchObject({ evi: null, ndwi: null, ndviDelta: null, scoutingPriority: 'healthy' })
    expect(evaluateSpectralZone(zone).diagnosis).toMatch(/Not assessed: canopy water .*; change since the last pass/)
    expect(evaluateSpectralZone({ ...zone, blue: 0.03 }).evi).toBeGreaterThan(0)
  })

  it('does not read a missing band as bare soil or as healthy', () => {
    for (const key of ['red', 'redEdge', 'nir'])
      expect(evaluateSpectralZone({ ...zone, [key]: Number.NaN })).toMatchObject({ vigorClass: 'not_assessed', scoutingPriority: 'not_assessed', anomalyFlag: false })
    expect(evaluateSpectralZone({ ...zone, red: 0, nir: 0 }).ndvi).toBeNull()
    const queue = evaluateSpectralPass([zone, { ...zone, zoneId: 'unread', red: Number.NaN }]).priorityQueue
    expect(queue.map(z => z.zoneId)).toEqual(['unread', 'Z'])
  })
})

describe('livestock thermal welfare', () => {
  const lambs = { species: 'lambs', ambientTempC: 4, relativeHumidityPct: 85, windSpeedMs: 10, solarLoad: 'shaded' } as const

  it('holds the herd without inventing readings when one is missing', () => {
    expect(evaluateLivestockThermalWelfare(lambs)).toMatchObject({ band: 'cold_danger', totalExtraWaterLitersDay: null })
    for (const key of ['species', 'ambientTempC', 'relativeHumidityPct', 'windSpeedMs', 'solarLoad'])
      expect(evaluateLivestockThermalWelfare({ ...lambs, [key]: undefined })).toMatchObject({ band: 'not_assessed', herdingPermitted: false, thi: null, windChillC: null })
  })

  it('does not call cold weather comfortable in the briefing when the wind is unknown', () => {
    const welfare = (ambientTempC: number) => buildGroundedFarmBriefing({ farmId: 1, farmName: 'Hof', ambientTempC, relativeHumidityPct: 80 })
      .items.find(item => item.category === 'livestock_welfare')!
    expect(welfare(-2)).toMatchObject({ severity: 'advisory', headline: 'No wind reading: cold stress not assessed' })
    expect(welfare(18).severity).toBe('ok')
  })
})

it('does not clear a slurry pit on hydrogen sulphide alone', () => {
  const pit = (slurryH2sPpm: number) => buildGroundedFarmBriefing({ farmId: 1, farmName: 'Hof', slurryH2sPpm }).items.find(item => item.category === 'storage_safety')!
  expect(pit(0)).toMatchObject({ severity: 'block', headline: 'Slurry pit air not measured: do not enter' })
  expect(pit(14).severity).toBe('block')
})

describe('tank mix', () => {
  const copper: TankMixComponent = { productName: 'Copper', formulation: 'WP_WG_DF', chemicalFamily: 'copper', ratePerHa: 2.5, unit: 'kg' }
  const oil: TankMixComponent = { productName: 'Oil', formulation: 'EC_EW', chemicalFamily: 'mineral_oil', ratePerHa: 4, unit: 'L' }
  const triazole: TankMixComponent = { productName: 'Folicur', formulation: 'EC_EW', chemicalFamily: 'triazole', ratePerHa: 1, unit: 'L' }
  const mix = (components: unknown[], change = {}) =>
    evaluateTankMixPlan({ waterVolumeLHa: 200, waterPh: 7, waterHardnessDh: 10, requiredDriftReductionPct: 75, components: components as TankMixComponent[], ...change })

  it('keeps the same two products incompatible however the family is written, or when it is not', () => {
    expect(mix([copper, oil]).incompatibilityWarnings.join()).toContain('phytotoxicity')
    expect(mix([{ ...copper, chemicalFamily: ' COPPER ' }, oil]).incompatibilityWarnings.join()).toContain('phytotoxicity')
    for (const chemicalFamily of [undefined, '', 'cuprous']) {
      const unknown = mix([{ ...copper, chemicalFamily }, oil])
      expect(unknown.compatible).toBe(false)
      expect(unknown.waterConditioning[0]).toContain('not assessed')
    }
    expect(mix([copper, triazole]).compatible).toBe(true)
    // No rule covers this product, so nothing was checked about it.
    expect(mix([copper, { ...triazole, chemicalFamily: 'other' }]).compatible).toBe(false)
  })

  it('names no nozzle for a drift class it does not know', () => {
    expect(mix([copper]).recommendedJkiNozzle).toContain('75%')
    for (const requiredDriftReductionPct of [60, 95, Number.NaN, undefined]) {
      const plan = mix([copper], { requiredDriftReductionPct })
      expect(plan.compatible).toBe(false)
      expect(plan.recommendedJkiNozzle).toStartWith('Not assessed')
    }
  })

  it('does not make up a rate, a unit or a place in the order', () => {
    const plan = mix([{ ...copper, formulation: 'paste', unit: undefined }, oil])
    expect(plan.compatible).toBe(false)
    expect(plan.walesMixingOrder[2]).toContain('Add Copper [formulation not known] (rate not known)')
  })
})

describe('EUDR statement', () => {
  /** A square of about `hectares` around the point. */
  const square = (lat: number, lon: number, hectares: number): Array<[number, number]> => {
    const dLat = Math.sqrt(hectares * 10_000) / 2 / 111_195
    const dLon = dLat / Math.cos(lat * Math.PI / 180)
    return [[lon - dLon, lat - dLat], [lon + dLon, lat - dLat], [lon + dLon, lat + dLat], [lon - dLon, lat + dLat], [lon - dLon, lat - dLat]]
  }
  const soy: EudrParcelInput = {
    parcelId: 'P', commodity: 'soy', areaHectares: 12, centroidLat: 48.6, centroidLon: 12.2, landUsePriorTo2020Dec31: 'cropland', polygonCoordinates: square(48.6, 12.2, 12),
  }
  const assess = (change: Partial<EudrParcelInput>) => buildEudrAndCarbonDds({ farmName: 'Hof', parcels: [{ ...soy, ...change }] })
  const reasons = (change: Partial<EudrParcelInput>) => assess(change).parcelIssues[0]?.reasons.join('; ') ?? ''

  it('accepts a boundary only for the parcel it belongs to', () => {
    expect(assess({}).deforestationFreeVerified).toBe(true)
    // A square of the right size in Brazil says nothing about a field in Bavaria.
    expect(assess({ polygonCoordinates: square(-12, -55, 12) }).deforestationFreeVerified).toBe(false)
    expect(reasons({ polygonCoordinates: square(-12, -55, 12) })).toMatch(/lies \d+ km away/)
    expect(reasons({ polygonCoordinates: square(48.6, 12.2, 40) })).toMatch(/encloses 4\d\.\d+ ha|encloses 39\.\d+ ha/)
    const [a, b, c, d] = square(48.6, 12.2, 12)
    expect(reasons({ polygonCoordinates: [a!, c!, b!, d!, a!] })).toContain('without crossings')
    expect(reasons({ polygonCoordinates: undefined })).toContain('needs its boundary')
  })

  it('accepts wood from a forest that the harvest did not degrade, and only when that is confirmed', () => {
    const wood = { commodity: 'wood', landUsePriorTo2020Dec31: 'forest' } as const
    expect(assess({ ...wood, forestDegradedAfter2020: false }).deforestationFreeVerified).toBe(true)
    expect(reasons({ ...wood, forestDegradedAfter2020: true })).toContain('degraded the forest')
    expect(reasons(wood)).toContain('not confirmed')
    // Soy on former forest is never deforestation-free, whatever is said about degradation.
    expect(reasons({ landUsePriorTo2020Dec31: 'forest', forestDegradedAfter2020: false })).toContain('was forest')
  })

  it('makes up neither a position nor a carbon price', () => {
    const lost = assess({ centroidLat: Number.NaN, polygonCoordinates: undefined, noTillAdopted: true })
    expect((lost.geoJsonFeatureCollection.features as Array<{ geometry: unknown }>)[0]!.geometry).toBeNull()
    expect(assess({ noTillAdopted: true }).estimatedAnnualCarbonCreditEur).toBeNull()
    expect(buildEudrAndCarbonDds({ farmName: 'Hof', carbonPriceEurPerTonne: 5, parcels: [{ ...soy, noTillAdopted: true }] }).estimatedAnnualCarbonCreditEur).toBe(21)
  })
})

describe('seeding rate', () => {
  const lot = { crop: 'Wheat', fieldHectares: 10, targetPlantsPerM2: 300, thousandGrainWeightG: 45, germinationPercent: 90, purityPercent: 100, fieldEmergenceLossPercent: 0 }

  it('invents no zones, bags or price', () => {
    expect(computeVariableSeedingPlan(lot)).toMatchObject({
      baseSeedRateKgHa: 150, totalSeedKg: 1500, bagsRequired: null, estimatedSeedCostEur: null, zones: [{ zoneName: 'Whole field', hectares: 10 }],
    })
  })

  it('refuses a lot or zones it cannot plan with', () => {
    for (const change of [{ germinationPercent: undefined }, { purityPercent: Number.NaN }, { fieldEmergenceLossPercent: undefined }, { germinationPercent: 9 }])
      expect(() => computeVariableSeedingPlan({ ...lot, ...change } as typeof lot)).toThrow(RangeError)
    expect(() => computeVariableSeedingPlan({ ...lot, zoneMultipliers: [{ zoneName: 'A', sharePct: 60, rateMultiplier: 1 }] })).toThrow('60 %')
  })
})

describe('orchard frost', () => {
  const night = { crop: 'apple', hectares: 1, accumulatedChillHoursBelow7C: 840, bloomStage: 'full_bloom', forecastMinTempC: -3, inversionTempAt15mC: -3, frostDurationHours: 30, overheadSprinklerAvailable: true } as const

  it('says a night without its readings was not assessed, and counts every frost hour', () => {
    expect(evaluateOrchardFrostPlan({ ...night, forecastMinTempC: Number.NaN })).toMatchObject({ frostRisk: 'not_assessed', recommendedMethod: 'not_assessed', criticalDamageTempC: null })
    // 3 mm/h on one hectare for 30 hours, not for 24.
    expect(evaluateOrchardFrostPlan(night).totalWaterRequiredM3).toBe(900)
  })
})

describe('farm-shop allergen label', () => {
  const label = (ingredients: string[], change: Partial<Parameters<typeof buildHofladenLmivLabel>[0]> = {}) => buildHofladenLmivLabel({
    productName: 'Aufstrich', producerName: 'Hof', lotCode: 'A-1', packedAtIso: '2026-06-10T08:00:00Z', shelfLifeDays: 7,
    ingredients, allergens: [], allergenReviewConfirmed: true, netWeightGrams: 250, ...change,
  })

  it.each([
    [['Weizenmehl', 'Vollmilch', 'Eigelb'], ['gluten', 'eggs', 'milk']],
    [['Tarwebloem', 'volle melk', 'scharreleieren'], ['gluten', 'eggs', 'milk']],
    [['Rye flour', 'Prawns', 'Anchovies', 'Mussels'], ['gluten', 'crustaceans', 'fish', 'molluscs']],
    [['Hafermilch', 'Erdnussbutter', 'Pindakaas'], ['gluten', 'peanuts']],
    [['Knollensellerie', 'Senfkörner', 'Sesam', 'Süßlupinenmehl', 'Kaliummetabisulfit'], ['celery', 'mustard', 'sesame', 'sulphites', 'lupin']],
    [['Garnalen', 'zalm', 'sojabonen', 'hazelnoten', 'mosselen', 'mosterd', 'selderij'], ['crustaceans', 'fish', 'soybeans', 'tree_nuts', 'celery', 'mustard', 'molluscs']],
  ])('finds what is not declared in %p', (ingredients, allergens) => {
    const undeclared = label(ingredients)
    expect(new Set<string>(undeclared.undeclaredAllergens)).toEqual(new Set(allergens))
    expect(undeclared.lmivCompliant).toBe(false)
    const declared = label(ingredients, { allergens: undeclared.undeclaredAllergens })
    expect([declared.lmivCompliant, declared.allergensWithoutIngredient]).toEqual([true, []])
  })

  it('does not see an allergen in a name that only looks like one', () => {
    const plain = ['Reis', 'Buchweizenmehl', 'Kakaobutter', 'Kokosmilch', 'Austernpilze', 'Muskatnuss', 'Butternusskürbis', 'Champignons', 'Wasser', 'Meersalz', 'Schweineschmalz', 'Crab apples']
    expect(label(plain)).toMatchObject({ undeclaredAllergens: [], ingredientsToReview: [], lmivCompliant: true })
  })

  it('sends an ingredient it does not know to a person', () => {
    const spiced = label(['Tomaten', 'Gewürzmischung', 'Käse (Milch, Kräuterzubereitung)'], { allergens: ['milk'] })
    expect(spiced).toMatchObject({ ingredientsToReview: ['Gewürzmischung', 'Käse (Milch, Kräuterzubereitung)'], allergenReviewComplete: false, lmivCompliant: false })
    expect(label(['Tomaten', 'Gewürzmischung'], { reviewedIngredients: ['gewürzmischung'] }).lmivCompliant).toBe(true)
    // Looking an ingredient up does not talk an allergen away.
    expect(label(['Vollmilch'], { reviewedIngredients: ['Vollmilch'] }).lmivCompliant).toBe(false)
  })

  it.each([
    ['Kakaomilch', ['milk']],
    ['Reissahne', ['milk']],
    ['Nussbutter', ['milk', 'tree_nuts']],
    ['Mandelsahne', ['milk', 'tree_nuts']],
    ['Eiernudeln', ['eggs', 'gluten']],
    ['Butterkekse', ['milk', 'gluten']],
    ['Milchbrötchen', ['milk', 'gluten']],
    ['Peanut butter cups', ['peanuts', 'milk']],
    ['Haselnussmilchschokolade', ['tree_nuts', 'milk']],
    ['egg noodles', ['eggs', 'gluten']],
    ['roomboterkoekjes', ['milk', 'gluten']],
    ['volkorenbrood', ['gluten']],
    // Soy sauce is mostly brewed with wheat, which its name does not say.
    ['sojasaus', ['soybeans']],
  ])('names what %p says and leaves the rest of it to a person', (ingredient, allergens) => {
    const reading = readIngredient(ingredient)
    expect([new Set<string>(reading.allergens), reading.known]).toEqual([new Set(allergens), false])
  })

  it('reads plant drinks and butters as the plant they are made of', () => {
    const plants = ['Hafermilch', 'oat milk', 'havermelk', 'Mandelmilch', 'almond milk', 'amandelmelk', 'Kokosmilch', 'coconut milk', 'Kakaobutter', 'shea butter', 'apple butter', 'peanut butter']
    expect(plants.map(name => [readIngredient(name).allergens.join(), readIngredient(name).known])).toEqual([
      ['gluten', true], ['gluten', true], ['gluten', true], ['tree_nuts', true], ['tree_nuts', true], ['tree_nuts', true],
      ['', true], ['', true], ['', true], ['', true], ['', true], ['peanuts', true],
    ])
  })

  it('knows a baked or pasta ingredient once its own parts are listed', () => {
    expect(readIngredient('Kekse (Weizenmehl, Butter, Eier)')).toEqual({ allergens: ['gluten', 'milk', 'eggs'], known: true })
    expect(readIngredient('Kekse')).toEqual({ allergens: ['gluten'], known: false })
    expect(readIngredient('Reisnudeln')).toEqual({ allergens: [], known: false })
    // Carob is no bread.
    expect(readIngredient('Johannisbrotkernmehl').allergens).toEqual([])
  })

  it('never turns down an allergen the maker declares', () => {
    const honest = label(['Tomaten', 'Gewürzmischung'], { allergens: ['celery'], reviewedIngredients: ['Gewürzmischung'] })
    expect(honest).toMatchObject({ lmivCompliant: true, highlightedAllergens: ['celery'], allergensWithoutIngredient: ['celery'] })
  })

  it('makes up neither a best-before date nor a weight', () => {
    expect(label(['Honig'], { packedAtIso: 'gestern' })).toMatchObject({ bestBeforeMhdIso: null, lmivCompliant: false })
    expect(label(['Honig'], { shelfLifeDays: Number.NaN, netWeightGrams: 0 })).toMatchObject({ bestBeforeMhdIso: null, netWeightGrams: null, storageTempNote: null, lmivCompliant: false })
  })
})

describe('parametric insurance', () => {
  it('pays on the deficit itself, not on its rounded figure', () => {
    const policy = (seasonalRainMm: number, baseline30YrRainMm: number) => evaluateParametricInsurance({
      policyNumber: 'P', insuredHectares: 100, sumInsuredEurPerHa: 1000, seasonalRainMm, baseline30YrRainMm, floweringHeatDaysAbove32C: 0,
    })
    expect(policy(162.6, 250)).toMatchObject({ rainfallDeficitPct: 34.96, droughtTriggered: false, estimatedPayoutEur: 0 })
    // Exactly 35 %, which binary arithmetic lands just beside.
    for (const [rain, baseline] of [[143, 220], [65, 100], [130, 200], [214.5, 330]] as const)
      expect([rain, policy(rain, baseline).droughtTriggered]).toEqual([rain, true])
  })
})

describe('drainage, greenhouse, apiary and organic checks', () => {
  it('assesses drainage only with the catch crop and the weir stated', () => {
    const drain = { fieldName: 'East', drainageNitrateMgPerL: 30, autumnResidualNminKgHa: 70, soilMoistureDeficitMm: 10, catchCropEstablished: false, controlledWeirInstalled: false }
    expect(evaluateDrainageNitrate(drain).leachingRisk).toBe('critical_red_zone')
    for (const key of ['drainageNitrateMgPerL', 'autumnResidualNminKgHa', 'soilMoistureDeficitMm', 'catchCropEstablished', 'controlledWeirInstalled'])
      expect(evaluateDrainageNitrate({ ...drain, [key]: undefined })).toMatchObject({ euNitrateDirectiveCompliant: null, leachingRisk: 'not_assessed', weirRecommendation: 'not_assessed' })
  })

  it('needs the leaf temperature to rule out condensation', () => {
    const house = { houseName: 'A', airTempC: 18, leafTempC: 17.5, relativeHumidityPct: 86, co2Ppm: 900, roofVentOpenPct: 0 }
    expect(evaluateGreenhouseClimate(house).botrytisRisk).toBe('low')
    expect(evaluateGreenhouseClimate({ ...house, leafTempC: 15 }).botrytisRisk).toBe('high_heat_and_vent')
    expect(evaluateGreenhouseClimate({ ...house, leafTempC: undefined as never })).toMatchObject({ botrytisRisk: 'not_assessed', vpdKpa: null, co2DosingAction: 'not_assessed' })
  })

  it('does not call an apiary healthy on a count, month or spray plan it does not have', () => {
    const hives = { apiaryName: 'Linde', hiveCount: 10, naturalMiteDropPerDay: 1, monthNumber: 5, nearbySprayScheduledWithin48h: false }
    expect(evaluateApiaryAndPollinators(hives)).toMatchObject({ varroaStatus: 'low', pollinationRevenueEur: null })
    expect(evaluateApiaryAndPollinators(hives).advisories.join()).toContain('healthy')
    for (const key of ['naturalMiteDropPerDay', 'monthNumber', 'nearbySprayScheduledWithin48h'])
      expect(evaluateApiaryAndPollinators({ ...hives, [key]: undefined }).advisories.join()).not.toContain('healthy')
    expect(evaluateApiaryAndPollinators({ ...hives, nearbySprayScheduledWithin48h: undefined }).beekeeperAdvanceNoticeRequired).toBeNull()
  })

  it('passes an organic audit only when inputs and parallel production are stated', () => {
    const audit = { farmName: 'Hof', crops: [{ crop: 'Weizen', kind: 'arable' as const, sowingDateIso: '2026-10-05' }], conversionStartIso: '2020-01-01', proposedInputSubstances: [], conventionalNeighborBufferM: 10, parallelConventionalSameCrop: false }
    expect(evaluateOrganicCertificationAudit({ ...audit, proposedInputSubstances: [] }).compliant).toBe(true)
    for (const key of ['proposedInputSubstances', 'parallelConventionalSameCrop', 'conventionalNeighborBufferM'])
      expect(evaluateOrganicCertificationAudit({ ...audit, proposedInputSubstances: [], [key]: undefined }).compliant).toBe(false)
    expect(evaluateOrganicCertificationAudit({ ...audit, proposedInputSubstances: [], conversionStartIso: 'spring' })).toMatchObject({ compliant: false, crops: [{ status: 'not_assessed' }], monthsInConversion: null })
  })
})

describe('fertigation, erosion, forest, vineyard and strip-trial checks', () => {
  it('does not clear a stock mix with a salt it does not know', () => {
    const mix = { targetEcMsCm: 2.2, sourceWaterEcMsCm: 0.5, dripLinePh: 5.9, singleStockTankMode: true, salts: ['potassium_nitrate'] }
    expect(evaluateFertigationMix(mix)).toMatchObject({ safeToInject: true, unknownSalts: [], netFertilizerEcMsCm: 1.7 })
    const unknown = evaluateFertigationMix({ ...mix, salts: ['calcium_nitrate', 'ammonium_sulfate'] })
    expect(unknown).toMatchObject({ safeToInject: false, unknownSalts: ['ammonium_sulfate'], tankAAssignment: ['calcium_nitrate'], tankBAssignment: [] })
    expect(evaluateFertigationMix({ ...mix, salts: [] }).safeToInject).toBe(false)
    expect(evaluateFertigationMix({ ...mix, singleStockTankMode: undefined as never }).safeToInject).toBe(false)
    expect(evaluateFertigationMix({ ...mix, sourceWaterEcMsCm: 2.6 }).safeToInject).toBe(false)
    expect(evaluateFertigationMix({ ...mix, dripLinePh: Number.NaN })).toMatchObject({ safeToInject: false, netFertilizerEcMsCm: null })
  })

  it('bars ploughing erosion land until the month and the next crop are known', () => {
    const plough = { fieldName: 'Hang', slopePercent: 5, slopeLengthM: 100, tillageMode: 'moldboard_plow' } as const
    expect(evaluateSoilErosion({ ...plough, designatedErosionClass: 'KWasser1' }).blocks.join()).toContain('give the month')
    expect(evaluateSoilErosion({ ...plough, designatedErosionClass: 'none' }).gaec5PlowingPermitted).toBe(true)
    const k2 = { ...plough, designatedErosionClass: 'KWasser2', monthNumber: 5, immediateSowing: true } as const
    expect(evaluateSoilErosion(k2).blocks.join()).toContain('45 cm')
    expect(evaluateSoilErosion({ ...k2, wideRowCrop: false }).gaec5PlowingPermitted).toBe(true)
  })

  it('gives no fire index or beetle verdict without the species and the weather', () => {
    const stand = { parcelName: 'Ridge', hectares: 10, dominantSpecies: 'spruce', airTempMaxC: 15, relativeHumidityPct: 70, daysSinceRain: 1 } as const
    expect(evaluateForestryAndWildfire(stand)).toMatchObject({ hotMachineryPermitted: true, barkBeetleSwarmingRisk: 'low' })
    for (const change of [{ dominantSpecies: 'fichte' }, { airTempMaxC: undefined }, { relativeHumidityPct: 140 }, { daysSinceRain: -1 }])
      expect(evaluateForestryAndWildfire({ ...stand, ...change } as never)).toMatchObject({ wildfireIndexWbi1To5: null, hotMachineryPermitted: false, barkBeetleSwarmingRisk: 'not_assessed' })
  })

  it('names no wine tier and no mildew risk from a missing reading', () => {
    const vines = { vineyardName: 'Steep', grapeVariety: 'Riesling', mustWeightOechsle: 90, titratableAcidityGL: 8, rainfall24hMm: 0, nightMinTempC: 12, leafWetnessHours: 0 }
    expect(evaluateViticultureStatus(vines)).toMatchObject({ praedikatTier: 'spaetlese', peronosporaRisk: 'low' })
    expect(evaluateViticultureStatus({ ...vines, leafWetnessHours: undefined as never })).toMatchObject({ praedikatTier: 'not_assessed', sugarAcidRatio: null, peronosporaRisk: 'not_assessed' })
  })

  it('judges a strip trial only on two pairs or more', () => {
    const trial = { trialName: 'N', cropPriceEurPerDt: 20, extraTreatmentCostEurHa: 30 }
    expect(() => analyzeStripTrial({ ...trial, pairs: [{ controlYieldDtHa: 70, treatmentYieldDtHa: 80 }] })).toThrow(RangeError)
    expect(() => analyzeStripTrial({ ...trial, pairs: [{ controlYieldDtHa: 70, treatmentYieldDtHa: 80 }, { controlYieldDtHa: 70, treatmentYieldDtHa: Number.NaN }] })).toThrow(RangeError)
  })
})

describe('field-science checks', () => {
  const night = { airTempAt1_5mC: 0, inversionTempAt15mC: 3, dewPointC: -1, windSpeedMs: 0.5, cloudCoverOctas: 0, blossomDamageThresholdC: -0.5 }

  it('compares the inversion and the cooling rate before rounding them', () => {
    expect(assessFrostInversionRisk({ ...night, inversionTempAt15mC: 1.5 }).mixingFlightEffective).toBe(true)
    // 1.46 C shows as 1.5 C and is still too weak to mix.
    expect(assessFrostInversionRisk({ ...night, inversionTempAt15mC: 1.46 })).toMatchObject({ inversionStrengthC: 1.5, mixingFlightEffective: false })
    // Exactly 1.5 C, which binary arithmetic lands just below.
    expect(assessFrostInversionRisk({ ...night, airTempAt1_5mC: 0.8, inversionTempAt15mC: 2.3 }).mixingFlightEffective).toBe(true)
    // 4.03 h shows as 4 h and is past the 4 h watch limit.
    expect(assessFrostInversionRisk({ ...night, airTempAt1_5mC: 3.127, inversionTempAt15mC: 6, dewPointC: 2 })).toMatchObject({ hoursUntilDamageThreshold: 4, risk: 'none' })
  })

  it('does not assess frost, water stress or trafficability from a missing reading', () => {
    expect(assessFrostInversionRisk({ ...night, dewPointC: Number.NaN })).toMatchObject({ risk: 'not_assessed', inversionStrengthC: null, hoursUntilDamageThreshold: null })
    const canopy = { canopyTempC: 28, airTempC: 27, vaporPressureDeficitKpa: 2, cropType: 'potato' } as const
    expect(computeCropWaterStress({ ...canopy, canopyTempC: Number.NaN })).toMatchObject({ cwsi: null, stressLevel: 'not_assessed', recommendedIrrigationMm: null })
    expect(computeCropWaterStress({ ...canopy, cropType: 'hops' as never }).stressLevel).toBe('not_assessed')
    const soil = { rainfallLast72hMm: 0, topsoilMoisturePercent: 20, clayPercent: 15, machineryAxleLoadTonnes: 4 }
    expect(assessSoilTrafficability({ ...soil, clayPercent: Number.NaN })).toMatchObject({ trafficabilityScore: null, heavyTractorSafe: false, compactionRisk: 'not_assessed' })
    // 54.6 falls short of the 55 a heavy tractor needs, and does not read as 55 either.
    expect(assessSoilTrafficability({ ...soil, machineryAxleLoadTonnes: 4 + 45.4 / 3.2 })).toMatchObject({ trafficabilityScore: 54, heavyTractorSafe: false })
  })

  it('seals no carbon figure nobody gave, and drops no detection it cannot place', () => {
    const season = { farmName: 'Hof', seasonYear: 2026, coverCropHectares: 10, reducedTillageHectares: 0, avoidedHerbicidePassesHa: 0, avoidedNitrogenKg: 0 }
    expect(computeCarbonMrvSummary(season).totalTCo2e).toBe(4.5)
    expect(() => computeCarbonMrvSummary({ ...season, avoidedNitrogenKg: Number.NaN })).toThrow(RangeError)
    expect(() => computeCarbonMrvSummary({ ...season, seasonYear: undefined as never })).toThrow(RangeError)
    expect(() => analyzeRecurringHotspots([{ season: '2026', kind: 'weed', x: Number.NaN, y: 0.2 }])).toThrow(RangeError)
  })
})

describe('sortie and dock planning', () => {
  it('plans no sortie without the flight back', () => {
    const job = { fieldName: 'F', treatedHectares: 10, applicationRateLPerHa: 20, tankCapacityL: 30, batteryEnduranceMinutes: 18, coverageRateHaPerMin: 0.22 }
    expect(planMultiSortieMission({ ...job, returnMinutes: 2 })).toMatchObject({ returnMinutes: 2, refillTurnaroundMinutes: 5 })
    expect(() => planMultiSortieMission(job as never)).toThrow(RangeError)
  })

  it('states no dock reserve from a missing figure, and compares before rounding', () => {
    const dock = { dockName: 'D', batteryCapacityWh: 10_000, currentSocPercent: 100, solarArrayWattsPeak: 0, expectedSunHoursNext48h: 0, baseLoadWatts: 100, ambientTempC: 15, plannedDroneCharges48h: 1, energyPerDroneChargeWh: 200 }
    expect(forecastDockEnergyAutonomy(dock)).toMatchObject({ projected48hSocPercent: 50, status: 'healthy' })
    // 39.7 % left is under the 40 % limit.
    expect(forecastDockEnergyAutonomy({ ...dock, energyPerDroneChargeWh: 1230 })).toMatchObject({ projected48hSocPercent: 39, status: 'conserve_scouting' })
    expect(forecastDockEnergyAutonomy({ ...dock, energyPerDroneChargeWh: undefined as never })).toMatchObject({ status: 'not_assessed', projected48hSocPercent: null, throttleNonCriticalFlights: true })
  })
})

describe('one figure for the same question', () => {
  const herd = { ambientTempC: 27, relativeHumidityPct: 60, windSpeedMs: 2, solarLoad: 'shaded' } as const

  it('blocks herding at the heat limit the drive gate uses', () => {
    // THI 75.6: over the limit of a standard and a shy mob, under that of a calm one.
    const cattle = (temperament?: 'calm' | 'standard' | 'shy') => evaluateLivestockThermalWelfare({ ...herd, species: 'beef_cattle', temperament })
    for (const profile of ['calm', 'standard', 'shy'] as const) {
      expect(cattle(profile).herdingMaxThi).toBe(envelopeFor(profile).maxThi)
      expect(cattle(profile).herdingPermitted).toBe(profile === 'calm')
    }
    expect(cattle()).toMatchObject({ herdingPermitted: false, herdingMaxThi: 72, band: 'heat_alert' })
    expect(cattle().recommendedWindow).not.toContain('morning hours')
    expect(evaluateLivestockThermalWelfare({ ...herd, species: 'dairy_cattle', temperament: 'calm' })).toMatchObject({ herdingPermitted: false, herdingMaxThi: envelopeFor('calm', { lactatingDairy: true }).maxThi })
    expect(evaluateLivestockThermalWelfare({ ...herd, species: 'beef_cattle', emergencyMove: true }).herdingPermitted).toBe(true)
    // THI 72.04 is over 72, although it prints as 72.0.
    const barely = evaluateLivestockThermalWelfare({ ...herd, species: 'beef_cattle', ambientTempC: 25.2616, relativeHumidityPct: 50 })
    expect(barely).toMatchObject({ thi: 72, herdingPermitted: false })
  })

  it('takes the blossom threshold from one table', () => {
    const plan = (crop: 'apple' | 'vineyard') => evaluateOrchardFrostPlan({ crop, hectares: 1, accumulatedChillHoursBelow7C: 1000, bloomStage: 'full_bloom', forecastMinTempC: 3, inversionTempAt15mC: 5, frostDurationHours: 3 }).criticalDamageTempC
    expect([plan('apple'), plan('vineyard')]).toEqual([-1.5, -1])
    const air = { airTempAt1_5mC: 1, inversionTempAt15mC: 4, dewPointC: -1, windSpeedMs: 1, cloudCoverOctas: 0 }
    expect(assessFrostInversionRisk(air)).toEqual(assessFrostInversionRisk({ ...air, blossomDamageThresholdC: -1 }))
  })

  it('credits soil carbon at the same rate in both estimates', () => {
    const summary = computeCarbonMrvSummary({ farmName: 'Hof', seasonYear: 2026, coverCropHectares: 3, reducedTillageHectares: 3, avoidedHerbicidePassesHa: 0, avoidedNitrogenKg: 0 })
    const statement = buildEudrAndCarbonDds({ farmName: 'Hof', parcels: [{ parcelId: 'P', commodity: 'soy', areaHectares: 3, centroidLat: 48.6, centroidLon: 12.1, landUsePriorTo2020Dec31: 'cropland', noTillAdopted: true, coverCropAdopted: true }] })
    expect(statement.estimatedAnnualSocTonnesCo2e).toBe(summary.totalTCo2e)
  })
})

describe('cold store on its way down', () => {
  const store = (change: Partial<Parameters<typeof evaluateColdStorageTuber>[0]>) => evaluateColdStorageTuber({
    cropUse: 'table_potato', stage: 'cooling_ramp', storeTempC: 11, coolingRateCPerDay: 0.4, relativeHumidityPct: 90, co2Ppm: 1500, roofSurfaceTempC: 11, daysSinceSproutTreatment: 5, ...change,
  })

  it('is no fault above its band while it cools', () => {
    expect(store({}).status).toBe('optimal')
    expect(store({ coolingRateCPerDay: 0 }).alerts.join()).toContain('outside')
    expect(store({ stage: 'holding' }).alerts.join()).toContain('outside')
    expect(store({ storeTempC: 3, roofSurfaceTempC: 3 }).alerts.join()).toContain('outside')
  })

  it('warns of acrylamide only for potatoes that are eaten', () => {
    const fast = (cropUse: 'table_potato' | 'processing_chips' | 'seed_potato' | 'onion_carrot') => store({ cropUse, coolingRateCPerDay: 0.9 })
    expect((['table_potato', 'processing_chips', 'seed_potato', 'onion_carrot'] as const).map(use => fast(use).sweeteningAcrylamideRisk)).toEqual([true, true, false, false])
    expect(fast('seed_potato').alerts.join()).toContain('0.5 C/day')
    expect(fast('onion_carrot').alerts).toEqual([])
  })
})
