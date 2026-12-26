import { db } from '@stacksjs/database'
import { describe, expect, it } from 'bun:test'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SlurrySpreadingAction } from '../../app/Actions/Agronomy/NutrientActions'
import { CropRotationAction } from '../../app/Actions/Agronomy/SoilActions'
import { DairyTankPickupAction, GrainDryingAction, SilageBiogasAction } from '../../app/Actions/Agronomy/StorageActions'
import { FirmwareAttestAction } from '../../app/Actions/Fleet/DeviceComplianceActions'
import { FarmGovernanceAction } from '../../app/Actions/Fleet/FarmPeopleActions'
import { MachineryEfficiencyAction, SwarmRouteAction } from '../../app/Actions/Fleet/MachineryActions'
import { inspectSqliteDbStats } from '../../app/Commands/DbStats'
import { evaluateCropRotation } from '../../app/Support/agronomy/crop-rotation'
import { calculateGrainDrying } from '../../app/Support/agronomy/grain-drying'
import { evaluateSilageAndBiogas } from '../../app/Support/agronomy/silage-biogas'
import { evaluateSlurrySpreadingGate } from '../../app/Support/agronomy/slurry-spreading'
import { evaluateMachineryEfficiency } from '../../app/Support/fleet/machinery-efficiency'
import { planSwarmFieldRoute } from '../../app/Support/fleet/swarm-router'
import { evaluateDairyTankPickup } from '../../app/Support/herding/dairy-tank'
import { recordVeterinaryTreatment } from '../../app/Support/herding/veterinary-withdrawal'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { evaluateFarmGovernance } from '../../app/Support/security/farm-governance'
import { signEdgeFirmwareManifest, verifyEdgeFirmwarePreTakeoff } from '../../app/Support/security/firmware-guard'
import { resolveApiKeyAccess } from '../../app/Support/session'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'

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

describe('Persistent API Key Quotas, DueV §6 Slurry, Dairy Tank, Rotation, Drying & Silage', () => {
  it('persists scoped API key sliding-window rate quotas across SQLite close/reopen and reports db:stats', () => {
    const dir = mkdtempSync(join(tmpdir(), 'openfarm-w10-'))
    const dbFile = join(dir, 'ops.sqlite')
    try {
      configureOperationalStorePath(dbFile)
      const key = createFarmApiKey({ farmId: 1001, userId: 1, label: 'Quota Key', scopes: ['fleet:read'] })
      const req = { headers: new Headers({ Authorization: `Bearer ${key.plaintext}` }) }

      expect(resolveApiKeyAccess(req, 'fleet:read', 2).valid).toBe(true)
      expect(resolveApiKeyAccess(req, 'fleet:read', 2).valid).toBe(true)

      // Simulate restart by reopening the same SQLite database.
      configureOperationalStorePath(dbFile)
      const third = resolveApiKeyAccess(req, 'fleet:read', 2)
      expect(third.valid).toBe(false)
      expect(third.status).toBe(429)
      expect(third.quotaHeaders['Retry-After']).toBeDefined()

      const stats = inspectSqliteDbStats(dbFile)
      expect(stats.dbBytes).toBeGreaterThan(0)
      expect(stats.kvNamespaces.length).toBeGreaterThanOrEqual(1)
    }
    finally {
      configureOperationalStorePath(null)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('enforces DueV §6 slurry Sperrfrist + 1h bare-arable incorporation and couples dairy pickup to TAMG withdrawal', () => {
    const winterBlock = evaluateSlurrySpreadingGate({
      dateIso: '2026-12-10T10:00:00Z',
      landCover: 'bare_arable',
      applicationMethod: 'trailing_hose',
      plannedIncorporationMinutes: 120,
      slopePercent: 12,
      distanceToWaterwayM: 4.5,
    })
    expect(winterBlock.permitted).toBe(false)
    expect(winterBlock.inBlockingPeriod).toBe(true)
    expect(winterBlock.blocks.length).toBeGreaterThanOrEqual(3)

    const springOk = evaluateSlurrySpreadingGate({
      dateIso: '2026-04-12T08:00:00Z',
      landCover: 'bare_arable',
      applicationMethod: 'direct_injection',
      slopePercent: 2,
      distanceToWaterwayM: 25,
      airTempC: 11,
      nRateKgHa: 70,
      soilFrozen: false,
      snowCovered: false,
      waterlogged: false,
      nitratePollutedArea: false,
      crop: 'spring_sown_crop',
      lastMainCropHarvestDateIso: '2025-08-02',
    })
    expect(springOk.permitted).toBe(true)

    recordVeterinaryTreatment({
      farmId: 1002,
      herdId: 5,
      productName: 'MastitisGuard',
      treatedHeadCount: 2,
      totalHerdHeadCount: 60,
      treatmentDays: 3,
      administeredAt: '2026-07-01T06:00:00Z',
      milkWithdrawalDays: 5,
      meatWithdrawalDays: 28,
    })

    const blockedMilk = evaluateDairyTankPickup({
      farmId: 1002,
      herdId: 5,
      volumeLiters: 4200,
      tankTempC: 3.8,
      minutesSinceMilkingEnd: 130,
      somaticCellCountPerMl: 110_000,
      totalBacterialCountPerMl: 15_000,
      tankId: 'T1',
      sampledAtIso: '2026-07-06T05:50:00Z',
      freezingPointC: -0.522,
      checkedAtIso: '2026-07-06T06:00:00Z',
    })
    expect(blockedMilk.clearedForDairyTanker).toBe(false)
    expect(blockedMilk.tamgMilkCleared).toBe(false)

    const bonusMilk = evaluateDairyTankPickup({
      farmId: 1002,
      herdId: 5,
      volumeLiters: 4200,
      tankTempC: 3.8,
      minutesSinceMilkingEnd: 130,
      somaticCellCountPerMl: 110_000,
      totalBacterialCountPerMl: 15_000,
      tankId: 'T1',
      sampledAtIso: '2026-07-12T05:50:00Z',
      freezingPointC: -0.522,
      checkedAtIso: '2026-07-12T06:00:00Z',
    })
    expect(bonusMilk.clearedForDairyTanker).toBe(true)
    expect(bonusMilk.qualityGrade).toBe('grade_s_bonus')

    // Reg. 853/2004: at most 8 C when collected daily, 6 C otherwise, and no limit for milk processed within 2 h.
    const tank = (tankTempC: number, minutesSinceMilkingEnd: number, extra: { dailyCollection?: boolean, processedWithinTwoHours?: boolean } = {}) => evaluateDairyTankPickup({
      farmId: 1002, herdId: 5, volumeLiters: 4200, tankTempC, minutesSinceMilkingEnd, somaticCellCountPerMl: 110_000, totalBacterialCountPerMl: 15_000, tankId: 'T1',
      sampledAtIso: '2026-07-12T05:59:00Z', freezingPointC: -0.522, checkedAtIso: '2026-07-12T06:00:00Z', ...extra,
    }).clearedForDairyTanker
    expect(tank(7, 30, { dailyCollection: true })).toBe(true)
    expect(tank(7, 300, { dailyCollection: true })).toBe(true)
    expect(tank(8.5, 300, { dailyCollection: true })).toBe(false)
    expect(tank(7, 30, { dailyCollection: false })).toBe(false)
    expect(tank(7, 30)).toBe(false)
    expect(tank(30, 60, { dailyCollection: true, processedWithinTwoHours: true })).toBe(true)
    expect(tank(30, 150, { dailyCollection: true, processedWithinTwoHours: true })).toBe(false)
  })

  it('audits crop rotation break intervals, grain drying EMC safety, and silage clamp stability', () => {
    const rot = evaluateCropRotation({
      fieldName: 'West Clay',
      previousCropsOldestFirst: ['oilseed_rape', 'winter_wheat', 'winter_barley'],
      proposedNextCrop: 'oilseed_rape',
    })
    expect(rot.phytosanitaryStatus).toBe('violation_break_interval')

    const wheatAfterMaize = evaluateCropRotation({
      fieldName: 'River Loam',
      previousCropsOldestFirst: ['sugar_beet', 'maize'],
      proposedNextCrop: 'winter_wheat',
    })
    expect(wheatAfterMaize.warnings.some(w => w.includes('Fusarium'))).toBe(true)

    const dry = calculateGrainDrying({
      crop: 'wheat',
      wetTonnes: 100,
      initialMoisturePct: 19,
      targetMoisturePct: 14,
      energyPriceEurPerKwh: 0.11,
      ambientTempC: 10,
      ambientRhPct: 95,
    })
    expect(dry.dryTonnes).toBeLessThan(95)
    expect(dry.estimatedDryingCostEur).toBeGreaterThan(500)

    const silage = evaluateSilageAndBiogas({
      substrate: 'maize_silage',
      clampWidthM: 12,
      clampHeightM: 3.5,
      clampLengthM: 45,
      freshMassTonnes: 1050,
      dryMatterPct: 35,
      dailyFeedOutTonnes: 4,
      season: 'summer',
    })
    expect(silage.aerobicSpoilageRisk).toBe('high_increase_feedout')
    expect(silage.estimatedMethaneNm3).toBeGreaterThan(100_000)
    // KTBL yields are per tonne of organic dry matter: 1050 t x 35 % DM x 95 % organic x 340 Nm^3.
    expect(silage.organicDryMatterTonnes).toBe(349.13)
    expect(silage.organicDmPctSource).toBe('ktbl_typical')
    expect(silage.estimatedMethaneNm3).toBe(Math.round(349.13 * 340))
    const assayed = evaluateSilageAndBiogas({ substrate: 'grass_silage', clampWidthM: 12, clampHeightM: 3.5, clampLengthM: 45, freshMassTonnes: 1000, dryMatterPct: 30, dailyFeedOutTonnes: 10, season: 'summer', organicDmPct: 88 })
    expect(assayed.organicDmPctSource).toBe('input')
    expect(assayed.estimatedMethaneNm3).toBe(Math.round(264 * 306))
  })
})

describe('ISOBUS Machinery, Swarm Routing, Firmware Attestation, Governance & E2E Handlers', () => {
  it('detects wheel-slip/combine loss, optimizes drone route, enforces firmware CVE blocklist, and checks BGB/ArbZG governance', () => {
    const combine = evaluateMachineryEfficiency({
      machineName: 'CLAAS Lexion 8700',
      machineKind: 'combine_harvester',
      wheelSlipPct: 18,
      currentTirePressureBar: 2.0,
      fuelLitersPerHa: 19,
      idleTimePct: 22,
      combineGrainLossPct: 2.4,
      expectedYieldTonnesHa: 9.0,
      grainPriceEurPerTonne: 220,
    })
    expect(combine.wheelSlipStatus).toBe('high_slip_adjust_tires')
    expect(combine.recommendedFieldTireBar).toBe(1.6)
    expect(combine.combineLossEurPerHa).toBeGreaterThan(40)

    const route = planSwarmFieldRoute({
      dockLat: 48.62,
      dockLon: 12.18,
      windFromDeg: 270,
      hectaresPerBattery: 15,
      fields: [
        { fieldId: 1, fieldName: 'Far', lat: 48.68, lon: 12.26, hectares: 16 },
        { fieldId: 2, fieldName: 'Near', lat: 48.622, lon: 12.182, hectares: 12 },
        { fieldId: 3, fieldName: 'Mid', lat: 48.65, lon: 12.22, hectares: 14 },
        { fieldId: 4, fieldName: 'South', lat: 48.61, lon: 12.17, hectares: 10 },
      ],
    })
    expect(route.orderedFields).toHaveLength(4)
    expect(route.totalFerryDistanceKm).toBeLessThanOrEqual(route.naiveDistanceKm)
    expect(route.recommendedTrackHeadingDeg).toBe(0)
    // 52 ha take four batteries of 15 ha, the first of which is already on board.
    expect(route.estimatedBatterySwaps).toBe(3)

    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const sha = createHash('sha256').update('dock-fw-2.5.0').digest('hex')

    const validFw = signEdgeFirmwareManifest({
      deviceClass: 'dock_v2',
      version: '2.5.0',
      artifactSha256: sha,
      sbomSha256: sha,
      releasedAt: '2026-06-01T00:00:00Z',
      keyId: 'of-fw-2026',
    }, priv)
    expect(verifyEdgeFirmwarePreTakeoff(validFw, pub, { expectedDeviceClass: 'dock_v2', expectedArtifactSha256: sha })).toEqual({ takeoffPermitted: true, reasons: [], notAssessed: [] })
    expect(verifyEdgeFirmwarePreTakeoff(validFw, pub).notAssessed.join()).toMatch(/expectedArtifactSha256.*expectedDeviceClass/)

    const revokedFw = signEdgeFirmwareManifest({
      deviceClass: 'dock_v2',
      version: '1.4.2',
      artifactSha256: sha,
      sbomSha256: sha,
      releasedAt: '2025-01-01T00:00:00Z',
      keyId: 'of-fw-2026',
    }, priv)
    expect(verifyEdgeFirmwarePreTakeoff(revokedFw, pub).takeoffPermitted).toBe(false)

    const gov = evaluateFarmGovernance({
      leases: [{ leaseId: 'L-1', parcelName: 'North 20ha', hectares: 20, annualRentEurHa: 480, leaseEndDateIso: '2028-06-20' }],
      harvestShifts: [{ workerName: 'M. Weber', shiftHours: 11.5, breakMinutes: 30, hoursRestSinceLastShift: 9 }],
    }, Date.parse('2026-06-15T00:00:00Z'))
    expect(gov.leases[0]?.urgency).toBe('due_30d')
    expect(gov.arbzgCompliant).toBe(false)
    expect(gov.arbzgViolations.length).toBeGreaterThanOrEqual(3)
  })

  it('serves all E2E API action handlers cleanly', async () => {
    // Half a request is refused: agronomy-calculator-inputs.test.ts sends the complete ones.
    expect((await SlurrySpreadingAction.handle(makeMockRequest({ jsonBody: { dateIso: '2026-04-15T08:00:00Z', landCover: 'bare_arable', applicationMethod: 'direct_injection' } }))).status).toBe(422)
    expect((await CropRotationAction.handle(makeMockRequest({ jsonBody: { proposedNextCrop: 'winter_barley' } }))).status).toBe(422)
    expect((await CropRotationAction.handle(makeMockRequest({ jsonBody: { previousCropsOldestFirst: ['oats', 'maize'], proposedNextCrop: 'winter_barley' } }))).status).toBe(200)
    expect((await GrainDryingAction.handle(makeMockRequest({ jsonBody: { wetTonnes: 80, initialMoisturePct: 18 } }))).status).toBe(422)
    expect((await GrainDryingAction.handle(makeMockRequest({ jsonBody: { crop: 'barley', wetTonnes: 80, initialMoisturePct: 18 } }))).status).toBe(200)
    expect((await SilageBiogasAction.handle(makeMockRequest({ jsonBody: { freshMassTonnes: 900 } }))).status).toBe(422)
    expect((await DairyTankPickupAction.handle(makeMockRequest({ jsonBody: { farmId: 1099, herdId: 9 } }))).status).toBe(401)
    const dairyKey = createFarmApiKey({ farmId: 1099, userId: 1, label: 'Dairy Tank Key', scopes: ['fmis:read'] })
    await db.unsafe('CREATE TEMP TABLE herds (id INTEGER, farm_id INTEGER, deleted_at TEXT)').execute()
    try {
      const complete = {
        herdId: 9, tankId: 'TANK-1', sampledAtIso: new Date(Date.now() - 60_000).toISOString(), volumeLiters: 4200, tankTempC: 3.8,
        minutesSinceMilkingEnd: 60, somaticCellCountPerMl: 110_000, totalBacterialCountPerMl: 15_000,
      }
      const pickup = (jsonBody: Record<string, unknown> = complete) => DairyTankPickupAction.handle(makeMockRequest({ headers: { Authorization: `Bearer ${dairyKey.plaintext}` }, jsonBody }))
      const unmeasured = await pickup({ herdId: 9, tankId: 'TANK-1', sampledAtIso: '2026-06-15T06:00:00Z' })
      expect(unmeasured.status).toBe(422)
      expect((await unmeasured.json()).missingFields).toEqual(['volumeLiters', 'tankTempC', 'minutesSinceMilkingEnd', 'somaticCellCountPerMl', 'totalBacterialCountPerMl'])
      expect((await pickup()).status).toBe(403)
      await db.unsafe('INSERT INTO temp.herds VALUES (9, 1099, NULL)').execute()
      expect((await (await pickup()).json()).data).toMatchObject({ clearedForDairyTanker: true, qualityGrade: 'grade_s_bonus' })
    }
    finally {
      await db.unsafe('DROP TABLE temp.herds').execute()
    }
    expect((await MachineryEfficiencyAction.handle(makeMockRequest({ jsonBody: { wheelSlipPct: 12 } }))).status).toBe(422)
    expect((await MachineryEfficiencyAction.handle(makeMockRequest({ jsonBody: { machineKind: 'tractor_tillage', wheelSlipPct: 12, currentTirePressureBar: 1.6, fuelLitersPerHa: 14, idleTimePct: 10 } }))).status).toBe(200)
    expect((await SwarmRouteAction.handle(makeMockRequest({ jsonBody: { dockLat: 48.62, dockLon: 12.18, windFromDeg: 270, hectaresPerBattery: 15, fields: [{ fieldId: 1, fieldName: 'Near', lat: 48.622, lon: 12.182, hectares: 12 }] } }))).status).toBe(200)
    // No fields, or no dock: no route is invented for them.
    expect((await SwarmRouteAction.handle(makeMockRequest({ jsonBody: { dockLat: 48.62, dockLon: 12.18 } }))).status).toBe(422)
    expect((await SwarmRouteAction.handle(makeMockRequest({ jsonBody: { fields: [{ fieldId: 1, lat: 48.622, lon: 12.182, hectares: 12 }] } }))).status).toBe(422)
    expect((await FarmGovernanceAction.handle(makeMockRequest({ jsonBody: { leases: [], harvestShifts: [] } }))).status).toBe(422)
    expect((await FarmGovernanceAction.handle(makeMockRequest({ jsonBody: { harvestShifts: [{ workerName: 'M. Weber', shiftHours: 9, breakMinutes: 45, hoursRestSinceLastShift: 12 }] } }))).status).toBe(200)

    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const sha = createHash('sha256').update('fw').digest('hex')
    const goodFw = signEdgeFirmwareManifest({
      deviceClass: 'dock_v2',
      version: '2.5.0',
      artifactSha256: sha,
      sbomSha256: sha,
      releasedAt: '2026-06-01T00:00:00Z',
      keyId: 'k1',
    }, priv)
    const fwKey = createFarmApiKey({ farmId: 1099, userId: 1, label: 'Firmware Attest Key', scopes: ['security:read'] })
    const prevPub = process.env.OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM
    process.env.OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM = pub
    try {
      expect((await FirmwareAttestAction.handle(makeMockRequest({ headers: { Authorization: `Bearer ${fwKey.plaintext}` }, jsonBody: { manifest: goodFw } }))).status).toBe(200)
      const badFwRes = await FirmwareAttestAction.handle(makeMockRequest({ headers: { Authorization: `Bearer ${fwKey.plaintext}` }, jsonBody: { manifest: { ...goodFw, version: '1.4.2' } } }))
      expect(badFwRes.status).toBe(422)
      expect(badFwRes.headers.get('content-type')).toContain('application/problem+json')
    }
    finally {
      if (prevPub === undefined)
        delete process.env.OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM
      else
        process.env.OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM = prevPub
    }
  })
})
