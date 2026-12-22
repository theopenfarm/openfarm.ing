import { describe, expect, it } from 'bun:test'
import { evaluateCopperFungicideCap } from '../../app/Support/agronomy/copper-fungicide-cap'
import { evaluateCrcfMrv } from '../../app/Support/agronomy/crcf-mrv'
import { validateAgronomicSafetyClamps } from '../../app/Support/agronomy/prescriptions'
import { evaluateDairyTankPickup } from '../../app/Support/herding/dairy-tank'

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
