import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { auditProjectDependencyPolicy } from '../../app/Commands/OpsDepsAudit'
import { evaluateGrainBakingQuality } from '../../app/Support/agronomy/grain-baking-quality'
import { evaluatePomeFruitStreif } from '../../app/Support/agronomy/pome-fruit-streif'
import { evaluateSeedPotatoVirus } from '../../app/Support/agronomy/seed-potato-virus'
import { evaluateSoilSensorCalibration } from '../../app/Support/agronomy/soil-sensor-cal'
import { evaluateNozzleCalibration } from '../../app/Support/fleet/nozzle-calibration'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { evaluateBarnFireAndLightning } from '../../app/Support/security/barn-fire-lightning'
import { runCyberPhysicalChaosDrill } from '../../app/Support/security/chaos-drill'
import { evaluateFenceEnergizer } from '../../app/Support/security/fence-energizer'
import { recordHoldingAudit } from '../../app/Support/security/holding-audit'
import { attenuateHoldingMacaroon, mintHoldingMacaroon, verifyHoldingMacaroon } from '../../app/Support/security/macaroon-delegation'
import { evaluateSeasonalCrewCompliance } from '../../app/Support/security/seasonal-crew-compliance'
import { acceptTelemetrySequence, issueHoldingSignedTreeHead, verifyHoldingSignedTreeHead, verifyHoldingSthExtension } from '../../app/Support/security/sth-sequence'

describe('Wave 18 Macaroons, Signed Tree Heads, Chaos Drills, Agronomy, Safety & Live UI', () => {
  it('mints, offline-attenuates, verifies, and rejects tampered holding macaroons', () => {
    const token = mintHoldingMacaroon({
      farmId: 91801,
      subject: 'agronomist-1',
      caveats: ['action=read,write', 'expires_before=2099-01-01T00:00:00Z'],
    })
    const narrowed = attenuateHoldingMacaroon(token, 'parcel=Schlag-Nord')

    expect(verifyHoldingMacaroon(narrowed, { farmId: 91801, parcel: 'Schlag-Nord', action: 'read' }).valid).toBe(true)
    expect(verifyHoldingMacaroon(narrowed, { farmId: 91801, parcel: 'Schlag-Sued', action: 'read' }).valid).toBe(false)

    // Stripping the parcel caveat invalidates the chained HMAC signature.
    const stripped = { ...narrowed, caveats: narrowed.caveats.slice(0, -1) }
    expect(verifyHoldingMacaroon(stripped, { farmId: 91801, action: 'read' }).valid).toBe(false)
  })

  it('issues Ed25519 Signed Tree Heads and guards monotonic telemetry sequences', () => {
    const farmId = 91802
    const first = issueHoldingSignedTreeHead(farmId, 1_700_000_000_000)
    expect(verifyHoldingSignedTreeHead(first.sth)).toBe(true)

    recordHoldingAudit(farmId, {
      actor: 'tester',
      action: 'wave18.sth.append',
      target: 'audit-log',
      outcome: 'allow',
    })
    const second = issueHoldingSignedTreeHead(farmId, 1_700_000_010_000)
    expect(second.sth.treeSize).toBeGreaterThan(first.sth.treeSize)
    expect(verifyHoldingSthExtension(first.sth, second.sth).ok).toBe(true)

    // Detecting log rollback when a newer checkpoint claims a smaller treeSize
    expect(verifyHoldingSthExtension(second.sth, first.sth).ok).toBe(false)
    const tampered = { ...second.sth, treeSize: first.sth.treeSize }
    expect(verifyHoldingSthExtension(first.sth, tampered).ok).toBe(false)

    const devId = `sensor-${Date.now()}`
    expect(acceptTelemetrySequence(farmId, devId, 100).accepted).toBe(true)
    expect(acceptTelemetrySequence(farmId, devId, 100).accepted).toBe(false) // replay
    expect(acceptTelemetrySequence(farmId, devId, 98).accepted).toBe(true) // within reorder window
    expect(acceptTelemetrySequence(farmId, devId, 50).accepted).toBe(false) // stale outside window
  })

  it('enforces explicit opt-in on cyber-physical chaos readiness drills', () => {
    const blocked = runCyberPhysicalChaosDrill({
      farmId: 91803,
      scenario: 'gnss_spoof_spike',
      optInConfirmed: false,
    })
    expect(blocked.executed).toBe(false)
    expect(blocked.status).toBe('blocked')

    const passed = runCyberPhysicalChaosDrill({
      farmId: 91803,
      scenario: 'ups_brownout',
      optInConfirmed: true,
      upsRuntimeMinutes: 60,
    })
    expect(passed.executed).toBe(true)
    expect(passed.status).toBe('passed')
  })

  it('evaluates electric fence Wolfschutz, hay-barn >= 70 C combustion, and MiLoG seasonal crew', () => {
    const weakFence = evaluateFenceEnergizer({
      paddockName: 'North-Sheep',
      fenceVoltageV: 3200,
      earthRodVoltageV: 420,
      leakageCurrentMa: 45,
      outputEnergyJoules: 1.0,
      fenceLengthKm: 4.0,
      wolfProtectionRequired: true,
    })
    expect(weakFence.status).toBe('critical')
    expect(weakFence.wolfProtectionCompliant).toBe(false)
    expect(weakFence.earthingHealthy).toBe(false)

    const hotBarn = evaluateBarnFireAndLightning({
      barnName: 'Hay-Barn-1',
      baleCoreTempC: 72,
      baleMoisturePct: 22,
      hasPvArray: true,
      pvSpdType12Installed: false,
      daysSinceLightningInspection: 1600,
    })
    expect(hotBarn.fireRiskLevel).toBe('imminent_ignition')
    expect(hotBarn.doNotMoveBales).toBe(true)
    expect(hotBarn.pvSurgeCompliant).toBe(false)
    expect(hotBarn.lightningCompliant).toBe(false)

    const crewFail = evaluateSeasonalCrewCompliance({
      crewLabel: 'Berry-Crew',
      workerCount: 16,
      hoursWorkedPerWorker: 160,
      grossPayPerWorkerEur: 1850, // EUR 11.56/h < 12.82
      monthlyHousingDeductionEur: 320,
      bunkroomTotalSqm: 72, // 4.5 m^2 < 6.0
      toiletCount: 1,
    })
    expect(crewFail.compliant).toBe(false)
    expect(crewFail.violations.length).toBe(4)
  })

  it('calibrates TDR soil probes, pome-fruit Streif/Mills, seed-potato PVY, milling wheat, and sprayer nozzles', () => {
    const frozenProbe = evaluateSoilSensorCalibration({
      probeId: 'p1',
      dielectricPermittivity: 5.5,
      soilTempC: -1.2,
      bulkEcDsM: 0.7,
      texture: 'loam',
      consecutiveIdenticalReadings: 1,
    })
    expect(frozenProbe.probeHealth).toBe('frozen_soil')
    expect(frozenProbe.irrigationAdvice).toBe('hold_invalid_probe')

    const appleBlock = {
      orchardBlock: 'Elstar-A',
      cultivar: 'Elstar',
      firmnessKgCm2: 7.4,
      solubleSolidsBrix: 12.5,
      starchIndex1To10: 5.5,
      fruitPotassiumMg100g: 120,
      fruitMagnesiumMg100g: 6,
      fruitCalciumMg100g: 3.8,
    }
    const apple = evaluatePomeFruitStreif({ ...appleBlock, leafWetnessHours: 20, meanWetTempC: 19 })
    expect(apple.harvestWindow).toBe('optimal_ca_storage')
    expect(apple.bitterPitRisk).toBe('high')
    expect(apple.millsScabRisk).toBe('severe')
    // Revised Mills table: 11 h at 10 C and 6 h at 20 C are light infections, which Mills' 1944 table missed.
    const scab = (leafWetnessHours: number, meanWetTempC: number) => evaluatePomeFruitStreif({ ...appleBlock, leafWetnessHours, meanWetTempC }).millsScabRisk
    expect(scab(11, 10)).toBe('light')
    expect(scab(10, 10)).toBe('none')
    expect(scab(6, 20)).toBe('light')
    expect(scab(41, 1)).toBe('light')
    expect(scab(48, 0.5)).toBe('none')

    const seedPotato = evaluateSeedPotatoVirus({
      parcelName: 'Seed-1',
      category: 'S',
      myzusPersicaePerYellowTrap: 18,
      cumulativeVectorIndex: 92,
      isolationDistanceToWareMeters: 300,
      daysUntilHaulmKillDeadline: 2,
      roguingCompleted: false,
    })
    expect(seedPotato.isolationCompliant).toBe(false)
    expect(seedPotato.haulmDesiccationAction).toBe('immediate_haulm_kill')

    const wheatE = evaluateGrainBakingQuality({
      lotId: 'LOT-E',
      crudeProteinPct: 14.5,
      hagbergFallingNumberSec: 310,
      zelenySedimentationMl: 52,
      hectoliterWeightKgHl: 81,
      moisturePct: 14.0,
      baseMarketPriceEurPerTonne: 230,
      tonnes: 100,
    })
    expect(wheatE.grade).toBe('E')
    expect(wheatE.netPriceEurPerTonne).toBe(254)

    const sprouted = evaluateGrainBakingQuality({
      lotId: 'LOT-SPROUT',
      crudeProteinPct: 14.2,
      hagbergFallingNumberSec: 180,
      zelenySedimentationMl: 45,
      hectoliterWeightKgHl: 79,
      moisturePct: 16.5,
      baseMarketPriceEurPerTonne: 230,
      tonnes: 100,
    })
    expect(sprouted.grade).toBe('Feed')
    expect(sprouted.sproutDamaged).toBe(true)

    const wornBoom = evaluateNozzleCalibration({
      sprayerId: 'BOOM-1',
      isoNozzleSize: 'ISO-03',
      nominalFlowAt3BarLMin: 1.2,
      operatingPressureBar: 3.0,
      measuredNozzleFlowsLMin: [1.18, 1.21, 1.38, 1.19, 1.2],
    })
    expect(wornBoom.jkiInspectionPass).toBe(false)
    expect(wornBoom.wornNozzleIndices).toEqual([3])
  })

  it('audits project dependency policy, live dashboard/account UI upgrades, and OpenAPI/SDK sync', () => {
    const depReport = auditProjectDependencyPolicy()
    expect(depReport.checkedCount).toBeGreaterThan(0)

    const dashboardView = readFileSync(resolve(process.cwd(), 'resources/views/dashboard.stx'), 'utf8')
    expect(dashboardView).toContain('{t:dashboard.postureTitle}')
    expect(dashboardView).toContain('{t:account.merkleAuditLabel}')

    const accountView = readFileSync(resolve(process.cwd(), 'resources/views/account.stx'), 'utf8')
    expect(accountView).toContain('{t:account.cryptoTitle}')
    expect(accountView).toContain('/two-factor/setup')

    const spec = buildOpenApi31Spec('https://openfarm.ing') as { paths: Record<string, unknown> }
    expect(spec.paths['/api/security/macaroon']).toBeDefined()
    expect(spec.paths['/api/security/signed-tree-head']).toBeDefined()
    expect(spec.paths['/api/security/chaos-drill']).toBeDefined()
    expect(spec.paths['/api/agronomy/pome-fruit']).toBeDefined()

    const sdkSource = generateTypeScriptSdkSource()
    expect(sdkSource).toContain('/api/security/fence-energizer')
    expect(sdkSource).toContain('/api/fleet/nozzle-calibration')
  })
})
