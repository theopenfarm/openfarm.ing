import { describe, expect, it } from 'bun:test'
import { dewPointC, saturationVapourPressureKpa, wetBulbC } from '../../app/Support/agronomy/psychrometrics'
import { evaluateSeedPassport } from '../../app/Support/agronomy/seed-passport'
import { computeVariableSeedingPlan, seedRate } from '../../app/Support/agronomy/seeding-rate'
import { EARTH_MEAN_RADIUS_M, greatCircleKm, greatCircleMeters } from '../../app/Support/geospatial/great-circle'

describe('psychrometrics', () => {
  it('matches the FAO-56 saturation vapour pressure table', () => {
    // FAO-56 Annex 2, table 2.3: 20 C is 2.338 kPa, 30 C is 4.243 kPa.
    expect(saturationVapourPressureKpa(20)).toBeCloseTo(2.338, 3)
    expect(saturationVapourPressureKpa(30)).toBeCloseTo(4.243, 3)
  })

  it('gives a dew point that saturates on the same curve', () => {
    const airs: Array<[number, number]> = [[20, 50], [4, 95], [-5, 70], [35, 20]]
    for (const [t, rh] of airs) {
      const td = dewPointC(t, rh)
      expect(saturationVapourPressureKpa(td)).toBeCloseTo(saturationVapourPressureKpa(t) * rh / 100, 6)
    }
    expect(dewPointC(20, 100)).toBeCloseTo(20, 9)
    expect(Number.isFinite(dewPointC(20, 0))).toBe(true)
  })

  it('reproduces the worked example in Stull (2011)', () => {
    // Stull's paper: 20 C at 50 per cent relative humidity is a 13.7 C wet bulb.
    expect(wetBulbC(20, 50)).toBeCloseTo(13.7, 1)
    expect(wetBulbC(20, 0)).toBe(wetBulbC(20, 5))
  })
})

describe('great-circle distance', () => {
  it('measures a degree of latitude on the mean sphere', () => {
    expect(greatCircleMeters(50, 10, 51, 10)).toBeCloseTo((Math.PI * EARTH_MEAN_RADIUS_M) / 180, 6)
    expect(greatCircleKm(0, 0, 0, 180)).toBeCloseTo((Math.PI * EARTH_MEAN_RADIUS_M) / 1000, 6)
    expect(greatCircleMeters(52.5, 13.4, 52.5, 13.4)).toBe(0)
  })
})

describe('seed rate', () => {
  it('turns plants per square metre into kilograms per hectare', () => {
    // 300 plants at 90 per cent germination is 333.3 seeds, at 45 g per 1000 seeds 150 kg/ha.
    const rate = seedRate({ targetPlantsPerM2: 300, thousandGrainWeightG: 45, germinationPct: 90 })
    expect(rate.seedsPerM2).toBeCloseTo(333.333, 3)
    expect(rate.kgPerHa).toBeCloseTo(150, 6)
  })

  it('gives the planner and the seed passport the same rate for the same lot', () => {
    const lot = { germinationPct: 92, purityPct: 98, measuredTkwGrams: 50, targetPlantsPerM2: 300 }
    const passport = evaluateSeedPassport({
      botanicalName: 'Triticum aestivum',
      memberStateRegistration: 'DE-BY-10428',
      traceabilityLotCode: 'WW-2026-01',
      originCountryIso2: 'DE',
      seedCategory: 'z_saatgut',
      nominalTkwGrams: 48,
      quarantinePestFlags: [],
      ...lot,
    })
    const plan = computeVariableSeedingPlan({
      crop: 'Winter Wheat',
      fieldHectares: 10,
      targetPlantsPerM2: lot.targetPlantsPerM2,
      thousandGrainWeightG: lot.measuredTkwGrams,
      germinationPercent: lot.germinationPct,
      purityPercent: lot.purityPct,
      fieldEmergenceLossPercent: 0,
    })
    expect(plan.baseSeedRateKgHa).toBe(passport.adjustedSeedingRateKgPerHa)
  })
})
