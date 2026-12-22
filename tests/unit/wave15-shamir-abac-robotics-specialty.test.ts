import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { evaluateCsaFarmBox } from '../../app/Support/agronomy/csa-farmbox'
import { evaluateHopsTrellis } from '../../app/Support/agronomy/hops-trellis'
import { evaluateLandValuation } from '../../app/Support/agronomy/land-valuation'
import { evaluateRainwaterHarvest } from '../../app/Support/agronomy/rainwater-harvest'
import { evaluateSugarBeetClamp } from '../../app/Support/agronomy/sugar-beet-clamp'
import { evaluateTractorBallast } from '../../app/Support/fleet/tractor-ballast'
import { evaluateEquineWelfare } from '../../app/Support/herding/equine-welfare'
import { evaluateMilkingRobot } from '../../app/Support/herding/milking-robot'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { bulkheadRejectedTotal, evaluateHoldingAbac, runWithUpstreamBulkhead, validateHoldingRedirect } from '../../app/Support/security/abac-bulkhead'
import {
  appendHoldingKeyTransparency,
  combineHoldingRecoveryShares,
  splitHoldingRecoveryKey,
  verifyHoldingKeyTransparency,
} from '../../app/Support/security/shamir-key-transparency'

describe('Wave 15 Shamir Escrow, Key Transparency, ABAC, Bulkhead, Robotics, Specialty Crops & UI Upgrades', () => {
  it('splits and recovers master keys via GF(256) Shamir escrow and verifies Key Transparency logs', () => {
    const masterSeed = 'farm-master-key-bayern-2026-x9!'
    const shares = splitHoldingRecoveryKey(masterSeed, 3, 2)
    expect(shares.length).toBe(3)
    expect(combineHoldingRecoveryShares([shares[0]!, shares[2]!])).toBe(masterSeed)
    expect(combineHoldingRecoveryShares([shares[1]!, shares[2]!])).toBe(masterSeed)

    const farmId = 91501
    const e1 = appendHoldingKeyTransparency({ farmId, deviceId: 'dock-west-01', publicKeyMaterial: 'ed25519-pub-v1', action: 'register', actor: 'farmer-1' })
    const e2 = appendHoldingKeyTransparency({ farmId, deviceId: 'dock-west-01', publicKeyMaterial: 'ed25519-pub-v2', action: 'rotate', actor: 'farmer-1' })
    expect(e2.epoch).toBe(e1.epoch + 1)
    expect(verifyHoldingKeyTransparency(farmId, { epoch: e1.epoch, entryHash: e1.entryHash }).valid).toBe(true)
    expect(verifyHoldingKeyTransparency(farmId, { epoch: e1.epoch, entryHash: 'f'.repeat(64) }).equivocationDetected).toBe(true)
  })

  it('enforces explicit-deny ABAC rules, blocks open redirects, and sheds excess bulkhead concurrency', async () => {
    const legalHoldDeny = evaluateHoldingAbac({
      subject: { role: 'owner', farmId: 7, mfaVerified: true },
      resource: { farmId: 7, classification: 'confidential', legalHold: true },
      action: 'delete',
    })
    expect(legalHoldDeny.allowed).toBe(false)
    expect(legalHoldDeny.matchedRuleId).toBe('deny-legal-hold-delete')

    const nightContractor = evaluateHoldingAbac({
      subject: { role: 'contractor', farmId: 7, mfaVerified: false, insideGeofence: true },
      resource: { farmId: 7, classification: 'internal' },
      action: 'write',
      localHour24: 23,
    })
    expect(nightContractor.allowed).toBe(false)
    expect(nightContractor.matchedRuleId).toBe('deny-contractor-night-hours')

    const emergencyHalt = evaluateHoldingAbac({
      subject: { role: 'manager', farmId: 7, mfaVerified: false },
      resource: { farmId: 7, classification: 'internal' },
      action: 'emergency_halt',
    })
    expect(emergencyHalt.allowed).toBe(true)

    expect(validateHoldingRedirect('//attacker.example/login').safe).toBe(false)
    expect(validateHoldingRedirect('/dashboard/security').safe).toBe(true)

    let release!: () => void
    const blocker = new Promise<void>((resolve) => { release = resolve })
    const first = runWithUpstreamBulkhead(async () => {
      await blocker
      return 'done'
    }, 1)
    await expect(runWithUpstreamBulkhead(async () => 'shed', 1)).rejects.toThrow('bulkhead')
    release()
    expect(await first).toBe('done')
    expect(bulkheadRejectedTotal()).toBeGreaterThanOrEqual(1)
  })

  it('evaluates hops trellis, sugar-beet clamps, rainwater harvesting, CSA farm-boxes, and land valuation', () => {
    const hops = evaluateHopsTrellis({
      trellisHeightM: 7.5,
      canopyWetFromRain: true,
      forecastGustKmh: 82,
      anchorCableAgeYears: 14,
      meanTempC: 20,
      leafWetnessHours24h: 12,
      sprayerWindSpeedMs: 4.0,
      distanceToWaterOrDwellingM: 18,
    })
    expect(hops.wireCollapseRisk).toBe('critical')
    expect(hops.downyMildewRisk).toBe('high')
    expect(hops.sprayCleared).toBe(false)

    const beet = evaluateSugarBeetClamp({
      grossBeetTonnes: 750,
      dirtTarePct: 14,
      sugarContentPct: 18.0,
      clampCoreTempC: 11.5,
      forecastMinAirTempC: -4,
      daysInClamp: 20,
      fleeceCoverDeployed: false,
      cercosporaInfectedLeavesPct: 7,
      truckPayloadTonnes: 25,
    })
    expect(beet.fleeceCoverRequired).toBe(true)
    expect(beet.cercosporaActionDue).toBe(true)
    expect(beet.requiredTruckloads).toBe(30)

    const rain = evaluateRainwaterHarvest({
      roofAreaM2: 2000,
      roofMaterial: 'metal_or_glass',
      annualRainfallMm: 800,
      cisternCapacityM3: 100,
      currentCisternFillM3: 20,
      dailyWaterDemandM3: 5,
      potableWaterEurPerM3: 2.4,
    })
    expect(rain.annualHarvestableM3).toBe(1440)
    expect(rain.status).toBe('low_reserve')

    const csa = evaluateCsaFarmBox({
      smallBoxSubscribers: 100,
      familyBoxSubscribers: 80,
      smallBoxWeightKg: 4.5,
      familyBoxWeightKg: 8,
      availableHarvestKg: 900,
      smallBoxPriceEur: 22,
      familyBoxPriceEur: 36,
      packagingAndDeliveryCostPerBoxEur: 5,
      routeDurationHours: 6,
      coldPackAutonomyHours: 5.5,
    })
    expect(csa.shortfallDetected).toBe(true)
    expect(csa.coldChainSafe).toBe(false)

    const land = evaluateLandValuation({
      hectares: 25,
      bodenpunkte: 75,
      regionalBodenrichtwertEurPerM2: 4.2,
      hasIrrigationRight: true,
      hasAgriPvOrWindPotential: true,
      expectedNetContributionMarginEurPerHa: 1100,
      askingRentEurPerHa: 620,
    })
    expect(land.rentExceedsCeiling).toBe(true)
    expect(land.verdict).toBe('overpriced_rent')
  })

  it('evaluates BMEL equine welfare, AMS milking robots, tractor axle ballast, live UI views & TypeScript SDK', () => {
    const horse = evaluateEquineWelfare({
      withersHeightCm: 170,
      boxFloorAreaM2: 9.5,
      dailyTurnoutHours: 1,
      overnightMinTempC: 2,
      morningSunny: true,
      ragwortDetectedInPaddock: true,
      fecalEggCountEpg: 280,
      metabolicLaminitisProne: true,
    })
    expect(horse.bmelStallCompliant).toBe(false)
    expect(horse.fructanLaminitisRisk).toBe('high')
    expect(horse.paddockSafeForGrazing).toBe(false)
    expect(horse.dewormingIndicated).toBe(true)

    const ams = evaluateMilkingRobot({
      cowsAssignedToBox: 68,
      dailyMilkingsCompleted: 195,
      robotFreeTimePct: 8,
      hoursSinceLongestCowMilking: 16,
      quarterConductivityMsCm: 6.1,
      baselineConductivityMsCm: 4.9,
      cowYieldDropPct: 24,
    })
    expect(ams.boxStatus).toBe('overloaded')
    expect(ams.fetchCowAlert).toBe(true)
    expect(ams.mastitisEarlyWarning).toBe(true)

    const ballast = evaluateTractorBallast({
      enginePowerKw: 200,
      currentFrontAxleKg: 2800,
      currentRearAxleKg: 7200,
      hitchType: 'three_point_mounted',
      annualHeavyDraftHours: 500,
      dieselEurPerLiter: 1.55,
    })
    expect(ballast.status).toBe('add_front_ballast')
    expect(ballast.estimatedAnnualDieselSavingsEur).toBeGreaterThan(0)

    const secView = readFileSync(join(process.cwd(), 'resources/views/dashboard/security.stx'), 'utf8')
    expect(secView).toContain('/api/security/siem/export?format=ocsf')
    expect(secView).toContain('/api/sdk/typescript')
    expect(secView).toContain('{t:securityConsole.governanceTitle}')

    const playView = readFileSync(join(process.cwd(), 'resources/views/playground/agronomy.stx'), 'utf8')
    const playFn = readFileSync(join(process.cwd(), 'resources/functions/agronomy-lab.ts'), 'utf8')
    const agronomyBundle = `${playView}\n${playFn}`
    expect(agronomyBundle).toContain('/api/agronomy/soil-compaction')
    expect(agronomyBundle).toContain('/api/fleet/microgrid-agripv')

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('/api/security/shamir-escrow')
    expect(sdk).toContain('/api/herding/milking-robot')
    expect(sdk).toContain('/api/agronomy/hops-trellis')
  })
})
