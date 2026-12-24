import { db } from '@stacksjs/database'
import { describe, expect, it } from 'bun:test'
import { Buffer } from 'node:buffer'
import { SeedingPlanAction } from '../../app/Actions/Agronomy/CropPlanningActions'
import { TankMixAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { OrchardFrostAction } from '../../app/Actions/Agronomy/SpecialtyCropActions'
import { EudrCarbonAction } from '../../app/Actions/Agronomy/TraceabilityActions'
import { WaterPermitListAction, WaterPermitRecordAction } from '../../app/Actions/Agronomy/WaterActions'
import { GrazingPlanAction } from '../../app/Actions/Herding/LivestockFeedActions'
import { VeterinaryClearanceAction, VeterinaryTreatmentRecordAction } from '../../app/Actions/Herding/VeterinaryActions'
import { EnergyOptimizeAction } from '../../app/Actions/Fleet/FarmEnergyActions'
import { EvidenceSanitizeAction } from '../../app/Actions/Security/AuditEvidenceActions'
import { BiosecurityEvaluateAction } from '../../app/Actions/Security/FarmHazardActions'
import { evaluateHoldingComplianceWatchdog } from '../../app/Jobs/RunWave9ComplianceWatchdog'
import { buildEudrAndCarbonDds } from '../../app/Support/agronomy/eudr-carbon'
import { evaluateOrchardFrostPlan } from '../../app/Support/agronomy/orchard-frost'
import { computeVariableSeedingPlan } from '../../app/Support/agronomy/seeding-rate'
import { evaluateTankMixPlan } from '../../app/Support/agronomy/tank-mix'
import { recordWaterAbstraction, registerWaterPermit } from '../../app/Support/agronomy/water-permit'
import { optimizeFarmEnergySchedule } from '../../app/Support/fleet/energy-optimizer'
import { planRotationalGrazing } from '../../app/Support/herding/grazing-planner'
import { checkVeterinaryDispatchClearance, recordVeterinaryTreatment } from '../../app/Support/herding/veterinary-withdrawal'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { evaluateBiosecurityQuarantine } from '../../app/Support/security/biosecurity-quarantine'
import { sanitizeFieldEvidenceBinary } from '../../app/Support/security/evidence-sanitizer'

function makeMockRequest(opts: {
  headers?: Record<string, string>
  query?: Record<string, string | number>
  jsonBody?: Record<string, unknown>
} = {}): any {
  const headers = new Headers(opts.headers ?? {})
  const q = opts.query ?? {}
  return {
    headers,
    url: 'https://openfarm.ing/api/test',
    jsonBody: opts.jsonBody ?? {},
    get: (key: string) => q[key],
  }
}

describe('TAMG Veterinary Withdrawals, Epidemic Biosecurity & Rotational Grazing', () => {
  it('enforces TAMG milk & meat withdrawal locks and computes 6-month antibiotic therapy frequency', () => {
    recordVeterinaryTreatment({
      farmId: 901,
      herdId: 12,
      herdName: 'Dairy Herd North',
      productName: 'AmoxiVet LA',
      activeSubstance: 'Amoxicillin',
      isAntibiotic: true,
      treatedHeadCount: 5,
      totalHerdHeadCount: 50,
      treatmentDays: 4,
      administeredAt: '2026-07-01T08:00:00.000Z',
      milkWithdrawalDays: 5,
      meatWithdrawalDays: 28,
    })

    // End of treatment is July 5; milk clears July 10; meat clears Aug 2.
    const milkBlocked = checkVeterinaryDispatchClearance(901, 12, 'milk_delivery', '2026-07-07T08:00:00.000Z')
    expect(milkBlocked.cleared).toBe(false)
    expect(milkBlocked.halfYearTherapyFrequency).toBe(0.4)

    const milkCleared = checkVeterinaryDispatchClearance(901, 12, 'milk_delivery', '2026-07-11T08:00:00.000Z')
    expect(milkCleared.cleared).toBe(true)

    const meatStillBlocked = checkVeterinaryDispatchClearance(901, 12, 'slaughter_dispatch', '2026-07-20T08:00:00.000Z')
    expect(meatStillBlocked.cleared).toBe(false)
    expect(checkVeterinaryDispatchClearance(901, 12, 'slaughter_dispatch', '2026-08-05T08:00:00.000Z').cleared).toBe(true)
  })

  it('enforces ASF/HPAI/BTV-3 Sperrzone biosecurity protocols and plans rotational pasture grazing', () => {
    const asf = evaluateBiosecurityQuarantine({
      holdingName: 'Hof Nord',
      livestockKind: 'pigs',
      disease: 'african_swine_fever',
      distanceToOutbreakKm: 6,
      wheelDisinfectionActive: false,
      doublePerimeterFenceIntact: false,
    })
    expect(asf.zoneTier).toBe('sperrzone_2_infected')
    expect(asf.dispatchPermitted).toBe(false)
    expect(asf.complianceGaps.length).toBeGreaterThanOrEqual(2)

    const hpai = evaluateBiosecurityQuarantine({
      holdingName: 'Hof Sued',
      livestockKind: 'poultry',
      disease: 'avian_influenza',
      distanceToOutbreakKm: 12,
      wheelDisinfectionActive: true,
      visitorLogEnforced: true,
      indoorHousingActive: true,
    })
    expect(hpai.zoneTier).toBe('sperrzone_1_buffer')
    expect(hpai.dispatchPermitted).toBe(true)

    const grazing = planRotationalGrazing({
      paddockName: 'River Meadow 3',
      paddockHectares: 10,
      preGrazingCoverKgDmHa: 3000,
      targetResidualKgDmHa: 1500,
      dailyGrowthKgDmHa: 40,
      headCount: 30,
      averageLiveweightKg: 550,
      intakePctLiveweight: 2.8,
    })
    expect(grazing.herdGve).toBe(33)
    expect(grazing.grazingDaysAvailable).toBeGreaterThan(20)
    expect(grazing.overgrazingRisk).toBe('low')
  })
})

describe('Seeding, Tank-Mix, Water Quotas, Agri-PV Energy, EUDR, Orchard Frost & EXIF Guard', () => {
  it('computes TKG seeding rates, tank-mix WALES/JKI compatibility, water permits, energy savings, EUDR DDS, and orchard frost', () => {
    const seeding = computeVariableSeedingPlan({
      crop: 'Winter Wheat',
      fieldHectares: 40,
      targetPlantsPerM2: 320,
      thousandGrainWeightG: 48,
      germinationPercent: 95,
      purityPercent: 100,
      fieldEmergenceLossPercent: 10,
      bagSizeKg: 50,
      zoneMultipliers: [
        { zoneName: 'Loam', sharePct: 50, rateMultiplier: 0.95 },
        { zoneName: 'Standard', sharePct: 30, rateMultiplier: 1 },
        { zoneName: 'Gravel crest', sharePct: 20, rateMultiplier: 1.15 },
      ],
    })
    expect(seeding.baseSeedRateKgHa).toBeGreaterThan(150)
    expect(seeding.zones).toHaveLength(3)
    expect(seeding.bagsRequired).toBeGreaterThan(100)

    const badMix = evaluateTankMixPlan({
      waterVolumeLHa: 200,
      waterPh: 8.2,
      waterHardnessDh: 18,
      requiredDriftReductionPct: 90,
      components: [
        { productName: 'Copper Oxychloride', formulation: 'WP_WG_DF', chemicalFamily: 'copper', ratePerHa: 2.5, unit: 'kg' },
        { productName: 'Paraffin Oil', formulation: 'EC_EW', chemicalFamily: 'mineral_oil', ratePerHa: 4.0, unit: 'L' },
        { productName: 'Glyphosate', formulation: 'SL', chemicalFamily: 'glyphosate', ratePerHa: 3.0, unit: 'L' },
      ],
    })
    expect(badMix.compatible).toBe(false)
    expect(badMix.recommendedJkiNozzle).toContain('90%')
    expect(badMix.waterConditioning[0]).toContain('Ammonium Sulfate')

    // WALES: a solution (SL) goes in with the S step, after the emulsifiable concentrate.
    const order = evaluateTankMixPlan({
      waterVolumeLHa: 200, waterPh: 6.5, waterHardnessDh: 6, requiredDriftReductionPct: 50,
      components: [
        { productName: 'Solo SL', formulation: 'SL', chemicalFamily: 'other', ratePerHa: 1, unit: 'L' },
        { productName: 'Emul EC', formulation: 'EC_EW', chemicalFamily: 'other', ratePerHa: 1, unit: 'L' },
        { productName: 'Gran WG', formulation: 'WP_WG_DF', chemicalFamily: 'other', ratePerHa: 0.2, unit: 'kg' },
      ],
    }).walesMixingOrder.join('\n')
    expect(order.indexOf('Gran WG')).toBeLessThan(order.indexOf('Emul EC'))
    expect(order.indexOf('Emul EC')).toBeLessThan(order.indexOf('Solo SL'))

    const seasonYear = new Date().getUTCFullYear()
    registerWaterPermit({ farmId: 905, permitId: 'WELL-A', seasonYear, annualLimitM3: 1000, sourceName: 'A' })
    const w1 = recordWaterAbstraction({ farmId: 905, permitId: 'WELL-A', seasonYear, eventId: 'a', addVolumeM3: 850 })
    expect(w1.allowed).toBe(true)
    expect(w1.permit.status).toBe('warning_80')
    const w2 = recordWaterAbstraction({ farmId: 905, permitId: 'WELL-A', seasonYear, eventId: 'b', addVolumeM3: 300 })
    expect(w2.allowed).toBe(false)

    // Expensive early hours, cheap sunny midday.
    const day = Array.from({ length: 24 }, (_, hour) => ({ hour, epexEurMwh: hour >= 11 && hour <= 15 ? 20 : 120, pvSurplusKw: hour >= 10 && hour <= 16 ? 8 : 0 }))
    const loads = [
      { loadId: 'dock', name: 'Drone Dock', powerKw: 6, durationHours: 2, priority: 'critical' as const },
      { loadId: 'pump', name: 'Irrigation Pump', powerKw: 15, durationHours: 4, priority: 'flexible' as const },
    ]
    const energy = optimizeFarmEnergySchedule({ upsBatterySocPct: 82, slots: day, loads })
    expect(energy.upsProtected).toBe(true)
    expect(energy.estimatedDailySavingsEur).toBeGreaterThan(0)
    // No prices, no schedule: none is made up.
    expect(() => optimizeFarmEnergySchedule({ upsBatterySocPct: 82, slots: [], loads })).toThrow(RangeError)

    // The same low price every hour: moving a load saves nothing.
    const flat = optimizeFarmEnergySchedule({ upsBatterySocPct: 82, slots: Array.from({ length: 24 }, (_, hour) => ({ hour, epexEurMwh: 10, pvSurplusKw: 0 })), loads })
    expect(flat.estimatedDailySavingsEur).toBe(0)
    expect(flat.baselineGridCostEur).toBe(flat.optimizedGridCostEur)
    // Half an hour at 2 kW is 1 kWh, not a whole hour's 2 kWh.
    const brief = optimizeFarmEnergySchedule({ upsBatterySocPct: 82, slots: [{ hour: 0, epexEurMwh: 100, pvSurplusKw: 0 }], loads: [{ loadId: 'f', name: 'Fan', powerKw: 2, durationHours: 0.5, priority: 'normal' }] })
    expect(brief.schedule[0]!.gridKwh).toBe(1)
    expect(brief.optimizedGridCostEur).toBe(0.1)
    // A load longer than the price window is reported, not cut short.
    const tooLong = optimizeFarmEnergySchedule({ upsBatterySocPct: 82, slots: day.slice(0, 3), loads: [loads[1]!] })
    expect(tooLong.schedule[0]!.unscheduledReason).toBe('longer_than_window')

    const eudr = buildEudrAndCarbonDds({
      farmName: 'Hofgut Lindenbach',
      parcels: [
        { parcelId: 'P-1', commodity: 'cattle_beef', areaHectares: 50, centroidLat: 48.62, centroidLon: 12.18, landUsePriorTo2020Dec31: 'permanent_grassland', noTillAdopted: true, coverCropAdopted: true },
        { parcelId: 'P-BAD', commodity: 'soy', areaHectares: 10, centroidLat: 48.63, centroidLon: 12.19, landUsePriorTo2020Dec31: 'forest' },
      ],
    })
    expect(eudr.deforestationFreeVerified).toBe(false)
    expect(eudr.nonCompliantParcelIds).toEqual(['P-BAD'])
    expect(eudr.estimatedAnnualSocTonnesCo2e).toBe(40)

    const frost = evaluateOrchardFrostPlan({
      crop: 'apple',
      hectares: 10,
      accumulatedChillHoursBelow7C: 880,
      bloomStage: 'full_bloom',
      forecastMinTempC: -2.0,
      inversionTempAt15mC: 1.5,
      frostDurationHours: 4,
    })
    expect(frost.frostRisk).toBe('critical_protect_now')
    expect(frost.recommendedMethod).toBe('drone_inversion_mixing')

    // Watchdog picks up water permit >= 80% for farm 905.
    const findings = evaluateHoldingComplianceWatchdog(905)
    expect(findings.some(f => f.category === 'water_permit')).toBe(true)
  })

  it('strips JPEG EXIF GPS segments, blocks polyglot uploads, and serves all E2E action handlers', async () => {
    const app1 = Buffer.from('Exif\0\0HOME_GPS_48.62_12.18', 'latin1')
    const len = app1.length + 2
    const jpegWithExif = Buffer.concat([
      Buffer.from([0xFF, 0xD8]),
      Buffer.from([0xFF, 0xE1, (len >> 8) & 0xFF, len & 0xFF]),
      app1,
      Buffer.from([0xFF, 0xDA, 0x00, 0x02, 0x55, 0x66, 0xFF, 0xD9]),
    ])
    const cleaned = sanitizeFieldEvidenceBinary(jpegWithExif, { includeBase64: true })
    expect(cleaned.allowed).toBe(true)
    expect(cleaned.exifSegmentsStripped).toBe(1)
    expect(Buffer.from(cleaned.sanitizedBase64 ?? '', 'base64').toString('latin1')).not.toContain('HOME_GPS')

    const key = createFarmApiKey({ farmId: 909, userId: 1, label: 'Key', scopes: ['fmis:read', 'fmis:write', 'security:write'] })
    const authHeaders = { Authorization: `Bearer ${key.plaintext}` }

    const polyglot = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.from('<svg onload=alert(1)>', 'utf8')])
    expect((await EvidenceSanitizeAction.handle(makeMockRequest({ jsonBody: { base64: polyglot.toString('base64') } }))).status).toBe(401)
    const polyRes = await EvidenceSanitizeAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { base64: polyglot.toString('base64') } }))
    expect(polyRes.status).toBe(422)
    expect(polyRes.headers.get('content-type')).toContain('application/problem+json')

    expect((await EvidenceSanitizeAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { base64: jpegWithExif.toString('base64') } }))).status).toBe(200)
    expect((await SeedingPlanAction.handle(makeMockRequest({ jsonBody: { fieldHectares: 25 } }))).status).toBe(422)
    expect((await TankMixAction.handle(makeMockRequest({ jsonBody: { waterHardnessDh: 16 } }))).status).toBe(422)
    expect((await EudrCarbonAction.handle(makeMockRequest({ jsonBody: { farmName: 'Hof' } }))).status).toBe(422)
    expect((await OrchardFrostAction.handle(makeMockRequest({ jsonBody: { crop: 'apple', forecastMinTempC: -2 } }))).status).toBe(422)
    expect((await GrazingPlanAction.handle(makeMockRequest({ jsonBody: { paddockHectares: 8 } }))).status).toBe(422)
    expect((await BiosecurityEvaluateAction.handle(makeMockRequest({ jsonBody: { disease: 'avian_influenza', distanceToOutbreakKm: 4 } }))).status).toBe(422)
    expect((await BiosecurityEvaluateAction.handle(makeMockRequest({ jsonBody: { livestockKind: 'poultry', disease: 'avian_influenza', distanceToOutbreakKm: 4 } }))).status).toBe(200)
    // A schedule needs the holding's own loads and prices.
    expect((await EnergyOptimizeAction.handle(makeMockRequest({ jsonBody: { upsBatterySocPct: 80 } }))).status).toBe(422)
    expect((await EnergyOptimizeAction.handle(makeMockRequest({ jsonBody: { upsBatterySocPct: 80, slots: [{ hour: 0, epexEurMwh: 90, pvSurplusKw: 0 }, { hour: 1, epexEurMwh: 40, pvSurplusKw: 0 }], loads: [{ loadId: 'f', name: 'Fan', powerKw: 3, durationHours: 1, priority: 'flexible' }] } }))).status).toBe(200)
    await db.unsafe('CREATE TEMP TABLE herds (id INTEGER, farm_id INTEGER, head_count INTEGER, deleted_at TEXT)').execute()
    try {
      const check = () => VeterinaryClearanceAction.handle(makeMockRequest({ headers: authHeaders, query: { herd_id: 2, activity: 'milk_delivery' } }))
      expect((await check()).status).toBe(403)
      await db.unsafe('INSERT INTO temp.herds VALUES (2, 909, 40, NULL)').execute()
      expect((await VeterinaryClearanceAction.handle(makeMockRequest({ headers: authHeaders }))).status).toBe(422)
      const treat = (extra: Record<string, unknown>) => VeterinaryTreatmentRecordAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { herdId: 2, productName: 'PenStrep', treatedHeadCount: 3, ...extra } }))
      // The withdrawal periods come from the vet; none is assumed.
      const unstated = await treat({ treatmentDays: 3 })
      expect(unstated.status).toBe(422)
      expect((await unstated.json()).missingFields).toEqual(['milkWithdrawalDays', 'meatWithdrawalDays'])
      expect((await treat({ treatmentDays: 3, milkWithdrawalDays: 5, meatWithdrawalDays: 28 })).status).toBe(201)
      expect((await (await check()).json()).data.clearance.cleared).toBe(false)
      // Milk and slaughter have different periods, so the question has to say which.
      expect((await VeterinaryClearanceAction.handle(makeMockRequest({ headers: authHeaders, query: { herd_id: 2 } }))).status).toBe(422)
    }
    finally {
      await db.unsafe('DROP TABLE temp.herds').execute()
    }
    const seasonYear = new Date().getUTCFullYear()
    registerWaterPermit({ farmId: 909, permitId: 'W-909', seasonYear, annualLimitM3: 5000, sourceName: 'B' })
    expect((await WaterPermitRecordAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { permitId: 'W-909', seasonYear, eventId: '1', addVolumeM3: 1200 } }))).status).toBe(201)
    expect((await WaterPermitListAction.handle(makeMockRequest({ headers: authHeaders }))).status).toBe(200)
    // A reading without its volume, or a permit without its limit, names what is missing.
    const unread = await WaterPermitRecordAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { permitId: 'W-909', seasonYear, eventId: '3' } }))
    expect([unread.status, (await unread.json()).missingFields]).toEqual([422, ['addVolumeM3']])
    const unlimited = await WaterPermitRecordAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { intent: 'register', permitId: 'W-910', seasonYear } }))
    expect([unlimited.status, (await unlimited.json()).missingFields]).toEqual([422, ['sourceName', 'annualLimitM3']])
    // Exceeding quota must return RFC 9457 Problem Details (422).
    const overQuota = await WaterPermitRecordAction.handle(makeMockRequest({ headers: authHeaders, jsonBody: { permitId: 'W-909', seasonYear, eventId: '2', addVolumeM3: 9000 } }))
    expect(overQuota.status).toBe(422)
    expect(overQuota.headers.get('content-type')).toContain('application/problem+json')
  })
})
