import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildGroundedFarmBriefing } from '../../app/Support/agronomy/farm-copilot'
import { evaluateCopperFungicideCap } from '../../app/Support/agronomy/copper-fungicide-cap'
import { planMultiSortieMission } from '../../app/Support/agronomy/mission-planner'
import { checkFieldEntryClearance, recordFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'
import { evaluateBeeProtectionGate } from '../../app/Support/agronomy/spray-compliance'
import { fetchFieldWeather } from '../../app/Support/agronomy/weather-provider'
import { checkVeterinaryDispatchClearance, recordVeterinaryTreatment } from '../../app/Support/herding/veterinary-withdrawal'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'
import { evaluateHoldingComplianceWatchdog } from '../../app/Jobs/RunWave9ComplianceWatchdog'

test('absent, corrupt and inaccessible treatment evidence are distinct', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
  const file = join(dir, 'test.db')
  const check = () => [checkFieldEntryClearance(1, 1, 'harvest'), checkVeterinaryDispatchClearance(1, 1, 'milk_delivery')]
  try {
    configureOperationalStorePath(file)
    expect(check().every(c => c.cleared)).toBe(true)
    const db = new Database(file)
    for (const ns of ['phi_rei_lockouts', 'tamg_vet_withdrawals'])
      db.query("INSERT INTO operational_kv_store VALUES (?, '1:1', '{', null, 'now')").run(ns)
    db.close()
    expect(check().every(c => c.unavailable && !c.cleared)).toBe(true)
    configureOperationalStorePath(dir)
    expect(check().every(c => c.unavailable && !c.cleared)).toBe(true)
  }
  finally {
    configureOperationalStorePath(null)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('therapy includes all 60 courses plus both substances of a combined treatment', () => {
  const treatment = { farmId: 8421, herdId: 2, productName: 'test', treatedHeadCount: 1, totalHerdHeadCount: 10,
    treatmentDays: 1, milkWithdrawalDays: 5, meatWithdrawalDays: 28, administeredAt: new Date(Date.now() - 55 * 86400000).toISOString() }
  for (let i = 0; i < 60; i++)
    recordVeterinaryTreatment(treatment)
  recordVeterinaryTreatment({ ...treatment, activeSubstances: ['A', 'B'] })
  expect(checkVeterinaryDispatchClearance(8421, 2, 'milk_delivery').halfYearTherapyFrequency).toBe(6.2)
  const long = recordVeterinaryTreatment({ ...treatment, treatmentDays: 31, milkWithdrawalDays: 100 })
  expect(Date.parse(long.milkClearedAt) - Date.parse(long.administeredAt)).toBe(131 * 86400000)
})

test('field activity deadlines use the latest relevant product and one parcel per watchdog finding', () => {
  const farmId = 8422
  const fieldId = 3
  const base = { farmId, fieldId, productName: 'test', reiHours: 24, phiDays: 200, grazingBanDays: 230 }
  const lock = recordFieldSprayLockout(base)
  recordFieldSprayLockout({ ...base, reiHours: 1, phiDays: 2, grazingBanDays: 1 })
  expect(() => recordFieldSprayLockout({ ...base, sprayedAt: new Date(Date.now() + 100000).toISOString() })).toThrow()
  expect(checkFieldEntryClearance(farmId, fieldId, 'harvest', new Date(Date.parse(lock.sprayedAt) - 1).toISOString()).cleared).toBe(true)
  const brief = buildGroundedFarmBriefing({ farmId, fieldId, farmName: 'Farm', windSpeedMs: 35, ambientTempC: 19, relativeHumidityPct: 64 })
  expect(JSON.stringify(brief)).toContain(lock.phiExpiresAt)
  expect(JSON.stringify(brief)).toContain(lock.reiExpiresAt)
  expect(JSON.stringify(brief)).not.toContain('Spray window open')
  for (const time of [Date.now(), Date.parse(lock.phiExpiresAt)])
    expect(evaluateHoldingComplianceWatchdog(farmId, time).find(f => f.category === 'phi_rei')?.message).toStartWith('1 parcel')
})

test('empty live weather cannot clear any flight or poison the live cache', async () => {
  const now = new Date('2026-05-08T12:00:00Z')
  const fetchJson = (data: unknown): typeof fetch => Object.assign(async () => Response.json(data), { preconnect: fetch.preconnect })
  const load = (data: unknown) => fetchFieldWeather(12, 13, { now, live: true, fetchImpl: fetchJson(data) })
  const empty = await load({})
  expect(empty.operational).toBe(false)
  expect(Object.values(empty.flightWindow)).not.toContain(true)
  const data = {
    utc_offset_seconds: 0,
    current: { time: '2026-05-08T12:00', interval: 900, temperature_2m: 20, relative_humidity_2m: 60, wind_speed_10m: 3, wind_gusts_10m: 4, precipitation: 1, cloud_cover: 50, visibility: 3000, dew_point_2m: 14 },
    current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', relative_humidity_2m: '%', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', precipitation: 'mm', cloud_cover: '%', visibility: 'm', dew_point_2m: '°C' },
  }
  const live = await load(data)
  expect(live.operational).toBe(true)
  expect(live.precipitationMmH).toBe(4)
  expect(live.flightWindow.sprayingPermitted).toBe(false)
  // Air at 15 m is no part of a forecast, so a clear calm night gives no frost verdict and no mixing flight.
  const night = new Date('2026-05-08T02:00:00Z')
  const frosty = await fetchFieldWeather(18, 13, { now: night, live: true, fetchImpl: fetchJson({ ...data,
    current: { ...data.current, time: '2026-05-08T02:00', temperature_2m: 0, dew_point_2m: -1, wind_speed_10m: 0.5, precipitation: 0, cloud_cover: 0 } }) })
  expect(frosty).toMatchObject({ operational: true, frostRisk: { risk: 'not_assessed', inversionStrengthC: null, mixingFlightEffective: false } })
  expect(frosty.frostRisk.advisory).toContain('15 m was not measured')
  expect(frosty.flightWindow.sprayingPermitted).toBe(false)
  // The DWD ICON endpoint answers visibility with null, so asking it left every lookup on sample weather.
  let asked = ''
  await fetchFieldWeather(14, 15, { now, live: true, fetchImpl: Object.assign(async (url: unknown) => {
    asked = String(url)
    return Response.json(data)
  }, { preconnect: fetch.preconnect }) as typeof fetch })
  expect(new URL(asked).pathname).toBe('/v1/forecast')
  const blind = await fetchFieldWeather(16, 17, { now, live: true, fetchImpl: fetchJson({ ...data, current: { ...data.current, visibility: null } }) })
  expect(blind.operational).toBe(false)
})

test('bee gate uses one local evening window and honors mix escalation', () => {
  const base = { beeClass: 'B2' as const, cropFloweringOrHoneydew: true, floweringWeedsInField: false, localHour24: 20 }
  expect(evaluateBeeProtectionGate(base).allowed).toBe(false)
  expect(evaluateBeeProtectionGate({ ...base, sunsetHourLocal24: 20, isAfterEveningBeeFlight: true }).allowed).toBe(true)
  expect(evaluateBeeProtectionGate({ ...base, localHour24: 23 }).allowed).toBe(false)
  expect(evaluateBeeProtectionGate({ ...base, beeClass: 'B4', tankMixContainsPyrethroid: true, tankMixContainsAzoleFungicide: true }).allowed).toBe(false)
})

test('loads reconcile under small tanks, return time, high reserve and truncation', () => {
  const base = { fieldName: 'F', treatedHectares: 0.1, applicationRateLPerHa: 100, tankCapacityL: 2, batteryEnduranceMinutes: 10, coverageRateHaPerMin: 1, minBatteryReservePercent: 65, returnMinutes: 1, outboundMinutes: 1 }
  const plan = planMultiSortieMission(base)
  expect(plan.sortieCount).toBe(5)
  expect(plan.sorties.every(s => s.estimatedLandingReservePercent >= 65 && s.tankLoadL <= 2)).toBe(true)
  expect(plan.sorties.reduce((sum, s) => sum + s.tankLoadL, 0)).toBeCloseTo(10)
  expect(() => planMultiSortieMission({ ...base, returnMinutes: 4 })).toThrow()
  // Getting there takes battery too: as long as getting back, unless it is said.
  const far = planMultiSortieMission({ ...base, outboundMinutes: undefined, returnMinutes: 1.5 })
  expect(far).toMatchObject({ outboundMinutes: 1.5, returnMinutes: 1.5 })
  expect(far.sorties[0]!.flightMinutes).toBeCloseTo(3.02)
  expect(() => planMultiSortieMission({ ...base, outboundMinutes: 0 })).toThrow(RangeError)
  // Five tank loads of exactly 1/3 ha: floating-point noise must not add a sixth of 2e-16 ha.
  const exact = planMultiSortieMission({ fieldName: 'F', treatedHectares: 5 / 3, applicationRateLPerHa: 3, tankCapacityL: 1, batteryEnduranceMinutes: 30, coverageRateHaPerMin: 1, returnMinutes: 2 })
  expect(exact.sortieCount).toBe(5)
  expect(exact.unplannedHectares).toBe(0)
  expect(exact.sorties.every(s => s.hectares > 0.3)).toBe(true)
  const partial = planMultiSortieMission({ ...base, treatedHectares: 4.02 })
  expect(partial.totalTankVolumeL).toBe(400)
  expect(partial.unplannedVolumeL).toBeCloseTo(2)
  expect(partial.totalTreatedHectares).toBe(4)
})

test('sub-centigram copper excess remains an excess', () => {
  expect(evaluateCopperFungicideCap({ parcelName: 'F', crop: 'hops', scheme: 'eu_standard', priorSixYearsAppliedKgCuHa: 24,
    currentYearAppliedKgCuHa: 4, plannedNextPassKgCuHa: 0.004, topsoilCopperMgPerKg: 10 }).passPermitted).toBe(false)
})
