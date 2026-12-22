import { describe, expect, it } from 'bun:test'
import type { TankMixComponent } from '../../app/Support/agronomy/tank-mix'
import { evaluateBeeProtectionB1B4 } from '../../app/Support/agronomy/bee-protection-b1b4'
import { evaluateBiodiversityHedgerow } from '../../app/Support/agronomy/biodiversity-hedgerow'
import { evaluateColdChainReefer } from '../../app/Support/agronomy/cold-chain-reefer'
import { evaluateCompostAndBiochar } from '../../app/Support/agronomy/compost-biochar'
import { evaluateCopperFungicideCap } from '../../app/Support/agronomy/copper-fungicide-cap'
import { evaluateCrcfMrv } from '../../app/Support/agronomy/crcf-mrv'
import { buildAgriculturalDamageClaim } from '../../app/Support/agronomy/damage-claim'
import { evaluateOrganicCertificationAudit } from '../../app/Support/agronomy/organic-audit'
import { validateAgronomicSafetyClamps } from '../../app/Support/agronomy/prescriptions'
import { evaluateTankMixPlan } from '../../app/Support/agronomy/tank-mix'
import { evaluateFuelTankAwsv } from '../../app/Support/fleet/fuel-tank-awsv'
import { evaluateCalfColostrum } from '../../app/Support/herding/calf-colostrum'
import { evaluateDairyTankPickup } from '../../app/Support/herding/dairy-tank'
import { evaluateLivestockTransport } from '../../app/Support/herding/livestock-transport'
import { evaluateSwineWelfare } from '../../app/Support/herding/swine-welfare'

/** Each rule as the text it cites states it. */
describe('raw milk limits, Reg. 853/2004 Annex III Section IX', () => {
  const pickup = (extra: Partial<Parameters<typeof evaluateDairyTankPickup>[0]> = {}) => evaluateDairyTankPickup({
    farmId: 90_411, herdId: 1, tankId: 'T1', volumeLiters: 4000, tankTempC: 3.8, minutesSinceMilkingEnd: 60, freezingPointC: -0.522, dailyCollection: true,
    sampledAtIso: '2026-07-12T05:30:00Z', checkedAtIso: '2026-07-12T06:00:00Z', somaticCellCountPerMl: 120_000, totalBacterialCountPerMl: 15_000, ...extra,
  })

  it('does not refuse the milk over one high sample', () => {
    const high = pickup({ somaticCellCountPerMl: 450_000 })
    expect(high.clearedForDairyTanker).toBe(true)
    expect(high.qualityGrade).toBe('penalty_warning')
    expect(high.advisories.join(' ')).toContain('three-month rolling average')
    expect(pickup({ totalBacterialCountPerMl: 130_000, plateCountAverage2MonthsPerMl: 40_000 }).clearedForDairyTanker).toBe(true)
  })

  it('gives three months to correct a breached average, then suspends delivery', () => {
    const breach = { somaticCellAverage3MonthsPerMl: 420_000 }
    expect(pickup(breach).clearedForDairyTanker).toBe(false)
    const open = pickup({ ...breach, limitBreachNotifiedAtIso: '2026-05-01T00:00:00Z' })
    expect(open.clearedForDairyTanker).toBe(true)
    expect(open.qualityGrade).toBe('penalty_warning')
    expect(open.advisories.join(' ')).toContain('2026-08-01')
    expect(pickup({ ...breach, limitBreachNotifiedAtIso: '2026-04-01T00:00:00Z' }).clearedForDairyTanker).toBe(false)
  })

  it('refuses an average it cannot read', () => {
    expect(pickup({ plateCountAverage2MonthsPerMl: Number.NaN }).qualityGrade).toBe('unknown')
  })
})

describe('copper per year', () => {
  const pass = (crop: 'vineyard' | 'hops', country?: string) => evaluateCopperFungicideCap({
    parcelName: 'P', crop, scheme: 'eu_standard', priorSixYearsAppliedKgCuHa: 12, currentYearAppliedKgCuHa: 2.5, plannedNextPassKgCuHa: 1, topsoilCopperMgPerKg: 20, country,
  })

  it('holds German parcels to 3 kg/ha, and hops to 4', () => {
    expect(pass('vineyard', 'DE').passPermitted).toBe(false)
    expect(pass('vineyard').annualCapKgCuHa).toBe(3)
    expect(pass('hops', 'DE').passPermitted).toBe(true)
    expect(pass('vineyard', 'FR').annualCapKgCuHa).toBe(4)
  })
})

describe('carbon removal, Reg. 2024/3012 Art. 2', () => {
  const project = (extra: Partial<Parameters<typeof evaluateCrcfMrv>[0]>) => evaluateCrcfMrv({
    practiceType: 'biochar_permanent', grossRemovedTonnesCo2e: 100, baselineVerifiedByLabOrModel: true, additionalityProven: true,
    monitoringCommitmentYears: 10, coBenefitBiodiversityPositive: true, tillageReversalEventDetected: false, ...extra,
  }).qualityCriteriaPassed

  it('asks biochar for evidence of storage, not for 200 years of monitoring', () => {
    expect(project({ centuriesOfStorageDemonstrated: true })).toBe(true)
    expect(project({})).toBe(false)
  })

  it('asks carbon farming for five years', () => {
    expect(project({ practiceType: 'soil_carbon_farming', monitoringCommitmentYears: 5 })).toBe(true)
    expect(project({ practiceType: 'soil_carbon_farming', monitoringCommitmentYears: 4 })).toBe(false)
  })
})

describe('distance to water when spraying, PflSchAnwV sec. 4a', () => {
  const spray = (waterwayDistanceM: number, greenStripAlongWater?: boolean) => validateAgronomicSafetyClamps({
    productKind: 'plant_protection', deliveryMode: 'tractor_isobus',
    zones: [{ zoneId: 'z1', ratePerHa: 1, unit: 'l_ha', areaHa: 1, waterwayDistanceM, greenStripAlongWater }],
  } as unknown as Parameters<typeof validateAgronomicSafetyClamps>[0]).violations.filter(v => v.includes('sec. 4a'))

  it('is 10 m, and 5 m behind a closed green strip', () => {
    expect(spray(9)).toHaveLength(1)
    expect(spray(10)).toHaveLength(0)
    expect(spray(5, true)).toHaveLength(0)
    expect(spray(4.9, true)).toHaveLength(1)
  })
})

describe('fuel tanks in water protection areas, AwSV sec. 49 and Anlage 5 and 6', () => {
  const tank = (dieselVolumeLiters: number, extra: Partial<Parameters<typeof evaluateFuelTankAwsv>[0]> = {}) => evaluateFuelTankAwsv({
    tankId: 'T', dieselVolumeLiters, doubleWalledWithLeakDetector: true, retentionBundVolumeLiters: 0, waterProtectionZone: 'none', installation: 'above_ground',
    monthsSinceExpertInspection: 1, ...extra,
  })

  it('bars every tank from zones I and II', () => {
    for (const waterProtectionZone of ['I', 'II'] as const)
      expect(tank(500, { waterProtectionZone }).violations.join()).toContain('49(1)')
  })

  it('allows 60 000 L above ground in zone III, but not underground, and nothing over 100 000 L', () => {
    expect(tank(60_000, { waterProtectionZone: 'III' }).awsvCompliant).toBe(true)
    expect(tank(60_000, { waterProtectionZone: 'III', installation: 'underground' }).violations.join()).toContain('49(2)')
    expect(tank(100_001, { waterProtectionZone: 'III' }).violations.join()).toContain('49(2)')
  })

  it('has every underground tank inspected, and the rest by size', () => {
    const months = (litres: number, extra = {}) => tank(litres, extra).inspectionIntervalMonths
    const underground = { installation: 'underground' }
    expect([900, 5000, 60_000].map(litres => months(litres))).toEqual([0, 0, 60])
    expect([900, 5000, 60_000].map(litres => months(litres, underground))).toEqual([60, 60, 60])
    expect([900, 5000, 60_000].map(litres => months(litres, { waterProtectionZone: 'III' }))).toEqual([0, 60, 60])
    expect(months(900, { ...underground, waterProtectionZone: 'III' })).toBe(30)
  })
})

describe('floor for pigs in transport', () => {
  const required = (averageLiveweightKg: number, crossBorder?: boolean) => evaluateLivestockTransport({
    species: 'pigs', headCount: 400, averageLiveweightKg, trailerFloorAreaM2: 60, plannedJourneyHours: 2, ambientTempC: 15, crossBorder,
  }).requiredFloorAreaM2

  it('follows TierSchTrV Anlage 2 within Germany and 235 kg/m2 across a border', () => {
    expect(required(25)).toBe(72)
    expect(required(25.1)).toBe(84)
    expect(required(121)).toBe(280)
    expect(required(25, true)).toBe(42.56)
  })
})

describe('calves in a group, TierSchNutztV sec. 10', () => {
  const pen = (hutchOrPenAreaM2PerCalf: number, calfAgeWeeks: number, liveWeightKg?: number) => evaluateCalfColostrum({
    calfBirthWeightKg: 42, colostrumBrixPct: 24, hoursSinceBirthAtFirstFeed: 2, firstFeedVolumeLiters: 4.5, housedIndividually: false,
    starterGrainIntakeKgPerDay: 1, hutchOrPenAreaM2PerCalf, calfAgeWeeks, liveWeightKg,
  })

  it('goes by live weight, and asks for it', () => {
    expect([[1.5, 149], [1.7, 150], [1.7, 220], [1.8, 221]].map(([area, kg]) => [pen(area!, 12, kg).tierSchNutztVCompliant, pen(area! - 0.01, 12, kg).tierSchNutztVCompliant]))
      .toEqual([[true, false], [true, false], [true, false], [true, false]])
    expect(pen(1.5, 12).tierSchNutztVCompliant).toBe(false)
    expect(pen(1.5, 12).advisories.join()).toContain('live weight')
    expect(pen(1.2, 1).tierSchNutztVCompliant).toBe(false)
  })
})

describe('pig housing forms, TierHaltKennzG Anlage 4', () => {
  const form = (areaPerPig: number, extra: Partial<Parameters<typeof evaluateSwineWelfare>[0]> = {}) => evaluateSwineWelfare({
    pigCount: 100, avgLiveWeightKg: 100, usablePenAreaM2: areaPerPig * 100, nh3Ppm: 8, co2Ppm: 1500, h2sPpm: 0, organicEnrichmentProvided: true,
    strawOrRootingAccess: true, schwarzWeissLockVerified: true, visitorHoursSinceLastPigContact: 72, ...extra,
  }).haltungsformTier

  it('never gives a closed barn more than Stall+Platz, however large', () => {
    expect(form(3)).toBe(2)
    expect([0.75, 0.84, 0.844].map(area => form(area))).toEqual([1, 1, 2])
    expect(form(0.844, { strawOrRootingAccess: false })).toBe(1)
  })

  it('asks for outdoor climate or a run, and its size, for the higher forms', () => {
    expect([1.29, 1.3].map(area => form(area, { outdoorAccess: 'outdoor_climate' }))).toEqual([2, 3])
    expect(form(1.1, { outdoorAccess: 'run' })).toBe(3)
    expect([49, 50].map(runAreaM2 => form(1, { outdoorAccess: 'run', runAreaM2 }))).toEqual([2, 4])
  })

  it('gives Bio only to a certified holding, and none to piglets or a barn in breach', () => {
    expect(form(1.5, { organicCertified: true })).toBe(5)
    expect(form(1, { avgLiveWeightKg: 28 })).toBeNull()
    expect(form(0.7)).toBeNull()
  })
})

describe('bees, BienSchV sec. 2', () => {
  const pass = (extra: Partial<Parameters<typeof evaluateBeeProtectionB1B4>[0]>) => evaluateBeeProtectionB1B4({
    parcelName: '', productBeeClass: 'B1', cropFlowering: false, floweringWeedsPresent: false, aphidHoneydewPresent: false, applicationHourLocal24: 12,
    sunsetHourLocal24: 21, tankMixContainsPyrethroid: false, tankMixContainsAzoleFungicide: false, ...extra,
  }).applicationPermitted

  it('needs the beekeeper within 60 m of a hive while bees fly', () => {
    expect([undefined, 0, 60, 61].map(hiveDistanceM => pass({ hiveDistanceM }))).toEqual([false, false, false, true])
    expect(pass({ hiveDistanceM: 30, beekeeperConsent: true })).toBe(true)
    expect(pass({ hiveDistanceM: 30, applicationHourLocal24: 21.5 })).toBe(true)
    expect(pass({ hiveDistanceM: 30, applicationHourLocal24: 21.5, isAfterEveningBeeFlight: false })).toBe(false)
    expect(pass({ productBeeClass: 'B2' })).toBe(false)
    expect(pass({ productBeeClass: 'B4' })).toBe(true)
  })

  it('rates a tank mix as the bee check does', () => {
    const mix = (families: string[], pyrethroidMixNote?: 'NB6623' | 'NB6612') => evaluateTankMixPlan({
      waterVolumeLHa: 200, waterPh: 7, waterHardnessDh: 10, requiredDriftReductionPct: 75, pyrethroidMixNote,
      components: families.map(chemicalFamily => ({ productName: chemicalFamily, formulation: 'SL', chemicalFamily, ratePerHa: 1, unit: 'L' } as TankMixComponent)),
    }).beeClassOfMix
    expect(mix(['pyrethroid', 'triazole'])).toBe('B1')
    expect(mix(['pyrethroid', 'triazole'], 'NB6623')).toBe('B2')
    expect(mix(['other_insecticide', 'triazole'], 'NB6623')).toBe('B1')
    expect(mix(['pyrethroid', 'pyrethroid'])).toBe('B1')
    expect(mix(['pyrethroid', 'copper'])).toBeNull()
  })
})

describe('compost hygiene, BioAbfV Anhang 2 Nr. 2.2.2.1', () => {
  const clean = (peakCoreTempC: number, daysAbove55C: number, daysAbove60C: number | undefined, daysAbove65C: number) => evaluateCompostAndBiochar({
    carbonPct: 36, nitrogenPct: 1.3, moisturePct: 55, peakCoreTempC, daysAbove55C, daysAbove60C, daysAbove65C,
  }).bioAbfvHygienized

  it('takes two weeks at 55 C, 6 days at 60 C or 3 days at 65 C', () => {
    expect([clean(58, 13, 0, 0), clean(58, 14, 0, 0)]).toEqual([false, true])
    expect([clean(62, 8, 5, 0), clean(62, 8, 6, 0)]).toEqual([false, true])
    expect([clean(66, 5, undefined, 2), clean(66, 5, undefined, 3)]).toEqual([false, true])
  })
})

describe('hedges, BNatSchG sec. 39 and GAPKondV sec. 19', () => {
  const work = (pruningScope: 'light_form_trim' | 'heavy_coppice' | 'removal', plannedPruningMonth: number, capPaymentRecipient?: boolean) => evaluateBiodiversityHedgerow({
    arableHectares: 100, nonProductiveFlowerStripAndHedgeHa: 5, maxDistanceBetweenHabitatsM: 100, plannedPruningMonth, pruningScope, capPaymentRecipient,
  }).blockedBy

  it('allows coppicing in winter and gentle cuts all year', () => {
    expect([2, 3, 9, 10].map(month => work('heavy_coppice', month).length)).toEqual([0, 1, 1, 0])
    expect(work('light_form_trim', 6)).toEqual([])
  })

  it('never lets a holding with CAP payments remove a hedge', () => {
    expect(work('removal', 12)).toEqual(['gapkondv_19'])
    expect(work('removal', 5, true)).toEqual(['bnatschg_39', 'gapkondv_19'])
    expect(work('removal', 12, false)).toEqual([])
  })
})

describe('damage claims, BJagdG sec. 34', () => {
  const claim = (cause: 'wild_boar_wildschaden' | 'hail', severityPct: number) => buildAgriculturalDamageClaim({
    farmName: 'Hof', fieldName: 'West', crop: 'Weizen', cause, discoveredAtIso: '2026-07-01T00:00:00Z', expectedYieldTonnesHa: 8, marketPriceEurPerTonne: 200,
    savedHarvestCostEurPerHa: 150, polygons: [{ areaHectares: 1, severityPct }],
  }, '2026-07-02T00:00:00Z')

  it('counts an abandoned hectare as lost whole when its harvest is saved', () => {
    expect(claim('hail', 95).netClaimEur).toBe(1450)
    expect(claim('hail', 89).netClaimEur).toBe(1424)
  })

  it('calls a deadline statutory only where the law sets one', () => {
    expect(claim('wild_boar_wildschaden', 50)).toMatchObject({ statutoryDeadlineAt: '2026-07-08T00:00:00.000Z', deadlineBasis: 'bjagdg_34' })
    expect(claim('hail', 50)).toMatchObject({ statutoryDeadlineAt: null, reportingDeadlineAt: '2026-07-05T00:00:00.000Z', deadlineBasis: 'typical_policy_term' })
  })
})

describe('cold chain, Reg. 853/2004 Annex III', () => {
  it('holds each kind of meat to its own limit', () => {
    const limit = (product: Parameters<typeof evaluateColdChainReefer>[0]['product']) => evaluateColdChainReefer({ product, tempSamplesC: [1], sampleIntervalMinutes: 10 }).maxAllowedTempC
    expect((['carcass_meat', 'poultry_meat', 'offal', 'minced_meat', 'meat_preparations'] as const).map(limit)).toEqual([7, 4, 3, 2, 4])
  })
})

describe('organic conversion, Reg. 2018/848 Annex II Part I 1.7.1 and Art. 10(4)', () => {
  const rate = (kind: 'arable' | 'perennial_forage' | 'perennial_orchard', sowingDateIso?: string, harvestDateIso?: string) => evaluateOrganicCertificationAudit({
    farmName: 'Hof', crops: [{ crop: 'X', kind, sowingDateIso, harvestDateIso }], conversionStartIso: '2024-03-01', proposedInputSubstances: [],
    conventionalNeighborBufferM: 10, parallelConventionalSameCrop: false, checkedAtIso: '2027-06-01',
  }).crops[0]!.status

  it('judges an arable crop by its sowing, however old the conversion is at harvest', () => {
    expect(rate('arable', '2026-03-01', '2026-08-01')).toBe('organic')
    expect(rate('arable', '2025-10-01', '2026-08-01')).toBe('in_conversion')
    expect(rate('arable', '2024-04-01', '2024-09-01')).toBe('conventional')
    expect(rate('arable', '2025-10-01')).toBe('conventional')
  })

  it('judges perennials by harvest or first use, and asks for the date', () => {
    expect(rate('perennial_orchard', undefined, '2027-02-28')).toBe('in_conversion')
    expect(rate('perennial_orchard', undefined, '2027-03-01')).toBe('organic')
    expect(rate('perennial_forage', undefined, '2026-03-01')).toBe('organic')
    expect(rate('perennial_orchard', '2020-01-01')).toBe('not_assessed')
    expect(rate('arable')).toBe('not_assessed')
    expect(rate('arable', '2026-04-01', '2026-03-01')).toBe('not_assessed')
  })
})
