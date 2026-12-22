import { describe, expect, test } from 'bun:test'
import { evaluateApiaryAndPollinators } from '../../app/Support/agronomy/apiary-pollinator'
import { evaluateAsparagusRidge } from '../../app/Support/agronomy/asparagus-ridge'
import { evaluateFarmSuccessionDscr } from '../../app/Support/agronomy/farm-succession-dscr'
import { evaluateFertigationMix } from '../../app/Support/agronomy/fertigation'
import { evaluateOilseedRapeAutumn } from '../../app/Support/agronomy/oilseed-rape-autumn'
import { evaluateRtkGnss } from '../../app/Support/fleet/rtk-gnss'
import { evaluateTractorBallast } from '../../app/Support/fleet/tractor-ballast'

// Each module's words must say what its verdict says.
describe('status text agrees with the verdict', () => {
  test('a mite load to monitor is not called healthy', () => {
    const apiary = evaluateApiaryAndPollinators({ apiaryName: 'Linde', hiveCount: 10, naturalMiteDropPerDay: 4, monthNumber: 5, nearbySprayScheduledWithin48h: false })
    expect(apiary.varroaStatus).toBe('monitor')
    expect(apiary.advisories.join(' ')).not.toContain('healthy')
  })

  test('a harvestable ridge outside 18-22 C is not called ideal', () => {
    const ridge = evaluateAsparagusRidge({ parcelName: 'Spargel', ridgeCoreTempC: 17, currentFoilSide: 'black_warming', leafWetnessHours: 2, airTempC: 15, harvestMonth: 5, harvestDay: 10, standAgeYears: 5 })
    expect(ridge.harvestStatus).toBe('active_optimal')
    expect(ridge.recommendations[0]).toContain('below the ideal')
  })

  test('a drip pH outside 5.5-6.2 is not called optimal', () => {
    const mix = evaluateFertigationMix({ targetEcMsCm: 2, sourceWaterEcMsCm: 0.4, dripLinePh: 6.4, singleStockTankMode: false, salts: ['potassium_nitrate'] })
    expect(mix.phAdvisory).toContain('slightly above')
  })

  test('the growth regulator flag follows the rosette advice', () => {
    const lush = evaluateOilseedRapeAutumn({ parcelName: 'Raps', leafCount: 14, rootCollarDiameterMm: 10, epicotylLengthCm: 1, fleaBeetlesPerYellowPan3Weeks: 0, phomaLeafSpotIncidencePct: 0 })
    expect(lush.winterHardiness).toBe('overgrown_winterkill_risk')
    expect(lush.growthRegulatorRecommended).toBe(true)
    const small = evaluateOilseedRapeAutumn({ parcelName: 'Raps', leafCount: 6, rootCollarDiameterMm: 6, epicotylLengthCm: 1.7, fleaBeetlesPerYellowPan3Weeks: 0, phomaLeafSpotIncidencePct: 0 })
    expect(small.recommendations[0]).toContain('avoid strong growth-retarding doses')
    expect(small.growthRegulatorRecommended).toBe(false)
  })

  test('succession guidance names the threshold that was missed', () => {
    const tight = evaluateFarmSuccessionDscr({ annualEbitdaEur: 114_000, annualDebtPrincipalEur: 100_000, totalDebtBalanceEur: 0, currentInterestRatePct: 0, annualAltenteilAnnuityEur: 0, annualFamilyLivingDrawEur: 0 })
    expect(tight.bankableStatus).toBe('restructure_before_handover')
    expect(tight.stressedDscr).toBeGreaterThanOrEqual(0.9)
    expect(tight.guidance).toContain('Baseline DSCR (1.14x) is below 1.15x')
    expect(tight.guidance).not.toContain('below 0.90x')
  })

  test('an RTK lockout gives its real reason', () => {
    const rtk = evaluateRtkGnss({ fixMode: 'rtk_fix', satellitesUsed: 5, pdop: 1.5, baselineDistanceKm: 5, correctionAgeSeconds: 2, operationType: 'tillage' })
    expect(rtk.status).toBe('lockout_manual_control')
    const lockout = rtk.advisories.at(-1)!
    expect(lockout).toContain('Only 5 satellites in use')
    expect(lockout).not.toContain('exceeds')
  })

  test('ballast deltas are the change the guidance names', () => {
    const light = evaluateTractorBallast({ enginePowerKw: 200, currentFrontAxleKg: 2800, currentRearAxleKg: 7200, hitchType: 'three_point_mounted', annualHeavyDraftHours: 500 })
    expect(light.guidance).toContain(`add ~${light.recommendedFrontBallastDeltaKg} kg front weight`)
    expect(light.recommendedRearBallastDeltaKg).toBe(0)
    const nose = evaluateTractorBallast({ enginePowerKw: 200, currentFrontAxleKg: 6000, currentRearAxleKg: 5000, hitchType: 'three_point_mounted', annualHeavyDraftHours: 500 })
    expect(nose.status).toBe('rebalance_rear')
    expect(nose.guidance).toContain(`remove ~${-nose.recommendedFrontBallastDeltaKg} kg`)
    const underweight = evaluateTractorBallast({ enginePowerKw: 200, currentFrontAxleKg: 3600, currentRearAxleKg: 4400, hitchType: 'three_point_mounted', annualHeavyDraftHours: 500 })
    expect(underweight.status).toBe('add_ballast')
    expect(underweight.guidance).not.toContain('well balanced')
  })
})
