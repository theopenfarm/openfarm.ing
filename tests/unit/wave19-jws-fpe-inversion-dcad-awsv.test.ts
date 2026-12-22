import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { auditRegulatoryPolicySunsets, regulatorySunsetRuleProblems } from '../../app/Commands/OpsSunsetAudit'
import { evaluateAsparagusRidge } from '../../app/Support/agronomy/asparagus-ridge'
import { evaluateBeeProtectionB1B4 } from '../../app/Support/agronomy/bee-protection-b1b4'
import { evaluateOilseedRapeAutumn } from '../../app/Support/agronomy/oilseed-rape-autumn'
import { evaluateSlurryStorageCapacity } from '../../app/Support/agronomy/slurry-storage-capacity'
import { evaluateThermalInversionSpray } from '../../app/Support/agronomy/thermal-inversion-spray'
import { evaluateTileDrainageMaintenance } from '../../app/Support/agronomy/tile-drainage-maintenance'
import { evaluateFuelTankAwsv } from '../../app/Support/fleet/fuel-tank-awsv'
import { evaluateTransitionCowDcad } from '../../app/Support/herding/transition-cow-dcad'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { buildSignedChunkedArtifactManifest, signHoldingDetachedJws, verifyHoldingDetachedJws } from '../../app/Support/security/detached-jws-manifest'
import { evaluateEdgeDeviceAttestation, pseudonymizeFarmIdentifier, verifyFarmIdentifierPseudonym } from '../../app/Support/security/fpe-attestation'

describe('Wave 19 Detached JWS, FPE Attestation, Policy Sunsets, Agronomy, Transition Cows, AwSV & UI', () => {
  it('signs and verifies RFC 7797 detached JWS and chunked orthomosaic manifests', () => {
    const farmId = 91901
    const payload = Buffer.from('OPENFARMING_ISOXML_ARCHIVE_V19')
    const signed = signHoldingDetachedJws(farmId, payload, { typ: 'application/isoxml' })
    expect(signed.detachedJws.split('.')[1]).toBe('')
    expect(verifyHoldingDetachedJws(signed.detachedJws, payload, signed.publicKeyPem).valid).toBe(true)
    expect(verifyHoldingDetachedJws(signed.detachedJws, Buffer.from('TAMPERED'), signed.publicKeyPem).valid).toBe(false)

    const manifest = buildSignedChunkedArtifactManifest({
      farmId,
      filename: 'field-north-ortho.tif',
      data: Buffer.alloc(3500, 0x55),
      chunkSizeBytes: 1024,
    })
    expect(manifest.chunkCount).toBe(4)
    expect(verifyHoldingDetachedJws(manifest.detachedJws, manifest.manifestDigestSha256, manifest.publicKeyPem).valid).toBe(true)
  })

  it('pseudonymizes farm identifiers preserving format and evaluates edge device attestation', () => {
    const farmId = 91902
    const raw = 'DE-09-8765-4321'
    const token = pseudonymizeFarmIdentifier(farmId, raw, { preservePrefixLength: 6 })
    expect(token.startsWith('DE-09-')).toBe(true)
    expect(token.length).toBe(raw.length)
    expect(token).not.toBe(raw)
    expect(verifyFarmIdentifierPseudonym(farmId, raw, token, { preservePrefixLength: 6 })).toBe(true)

    const now = Date.now()
    const validMeasurement = 'a'.repeat(64)
    const trusted = evaluateEdgeDeviceAttestation(
      {
        farmId,
        deviceId: 'dock-north-01',
        firmwareVersion: '2.6.0',
        measurementSha256: validMeasurement,
        secureBootEnabled: true,
        debugPortLocked: true,
        attestedAtMs: now - 10_000,
      },
      {
        minFirmwareVersion: '2.4.0',
        allowedMeasurementsSha256: [validMeasurement.toUpperCase()],
      },
      now,
    )
    expect(trusted.trusted).toBe(true)

    const untrusted = evaluateEdgeDeviceAttestation(
      {
        farmId,
        deviceId: 'dock-rogue-02',
        firmwareVersion: '1.8.0',
        measurementSha256: '000000',
        secureBootEnabled: false,
        debugPortLocked: false,
        attestedAtMs: now - 900_000,
      },
      {
        minFirmwareVersion: '2.4.0',
        allowedMeasurementsSha256: ['DEADBEEF1234'],
      },
      now,
    )
    expect(untrusted.trusted).toBe(false)
    expect(untrusted.failures.length).toBe(5)
  })

  it('enforces thermal-inversion spray lockout, tile-drainage ochre, asparagus Johanni, and Winterraps guards', () => {
    const inv = evaluateThermalInversionSpray({
      parcelName: 'Schlag-1',
      tempAt2mC: 9.0,
      tempAt10mC: 11.2,
      relativeHumidityPct: 82,
      windSpeedMs: 0.7,
      dropletSpectrum: 'fine',
    })
    expect(inv.inversionDetected).toBe(true)
    expect(inv.sprayAllowed).toBe(false)

    const drain = evaluateTileDrainageMaintenance({
      drainSystemId: 'D1',
      ferrousIronMgPerL: 3.4,
      drainWaterPh: 6.2,
      measuredOutletFlowLSec: 1.5,
      expectedDesignFlowLSec: 4.5,
      yearsSinceLastJetFlush: 4,
      waterTableDepthCm: 50,
      drySpellForecastDays: 2,
    })
    expect(drain.ochreCloggingRisk).toBe('high')
    expect(drain.blockageSuspected).toBe(true)
    expect(drain.flushRecommended).toBe(true)

    const spargelStop = evaluateAsparagusRidge({
      parcelName: 'Spargel-1',
      ridgeCoreTempC: 25.5,
      currentFoilSide: 'black_warming',
      leafWetnessHours: 14,
      airTempC: 22,
      harvestMonth: 6,
      harvestDay: 25,
      standAgeYears: 5,
    })
    expect(spargelStop.harvestStatus).toBe('stop_harvest_johanni')
    expect(spargelStop.stemphyliumRisk).toBe('high')

    const raps = evaluateOilseedRapeAutumn({
      parcelName: 'Raps-1',
      leafCount: 10,
      rootCollarDiameterMm: 10,
      epicotylLengthCm: 2.4,
      fleaBeetlesPerYellowPan3Weeks: 62,
      phomaLeafSpotIncidencePct: 14,
    })
    expect(raps.winterHardiness).toBe('overgrown_winterkill_risk')
    expect(raps.fleaBeetleThresholdExceeded).toBe(true)
    expect(raps.growthRegulatorRecommended).toBe(true)
  })

  const beeBase = () => ({
    parcelName: 'Raps-Bluehend',
    productBeeClass: 'B4' as const,
    cropFlowering: true,
    floweringWeedsPresent: false,
    aphidHoneydewPresent: false,
    applicationHourLocal24: 11,
    tankMixContainsPyrethroid: true,
    tankMixContainsAzoleFungicide: true,
  })

  it('enforces BienenschutzV B1-B4 tank-mix escalation, DueV §12 storage, transition-cow DCAD, and AwSV tank bunding', () => {
    const bee = evaluateBeeProtectionB1B4({
      parcelName: 'Raps-Bluehend',
      productBeeClass: 'B4',
      cropFlowering: true,
      floweringWeedsPresent: false,
      aphidHoneydewPresent: false,
      applicationHourLocal24: 11,
      tankMixContainsPyrethroid: true,
      tankMixContainsAzoleFungicide: true,
    })
    expect(bee.synergismEscalatedToB1).toBe(true)
    expect(bee.effectiveBeeClass).toBe('B1')
    expect(bee.applicationPermitted).toBe(false)

    // With NB6623 on the pyrethroid's approval the mix is B2: evening spraying after bee flight is allowed.
    const nb6623 = { ...beeBase(), pyrethroidMixNote: 'NB6623' as const }
    expect(evaluateBeeProtectionB1B4(nb6623).effectiveBeeClass).toBe('B2')
    expect(evaluateBeeProtectionB1B4(nb6623).applicationPermitted).toBe(false)
    expect(evaluateBeeProtectionB1B4({ ...nb6623, applicationHourLocal24: 21, sunsetHourLocal24: 21 }).applicationPermitted).toBe(true)
    // NB6612/NB6613 bar the mix where bees forage, and a mix never makes a product milder than its own class.
    expect(evaluateBeeProtectionB1B4({ ...beeBase(), pyrethroidMixNote: 'NB6613' }).effectiveBeeClass).toBe('B1')
    expect(evaluateBeeProtectionB1B4({ ...nb6623, productBeeClass: 'B1' }).effectiveBeeClass).toBe('B1')
    // Two insecticides, or a non-pyrethroid insecticide with an azole, are B1.
    expect(evaluateBeeProtectionB1B4({ ...beeBase(), tankMixContainsAzoleFungicide: false, tankMixContainsOtherInsecticide: true }).effectiveBeeClass).toBe('B1')
    expect(evaluateBeeProtectionB1B4({ ...beeBase(), tankMixContainsPyrethroid: false, tankMixContainsOtherInsecticide: true }).effectiveBeeClass).toBe('B1')
    expect(evaluateBeeProtectionB1B4({ ...beeBase(), tankMixContainsPyrethroid: false }).effectiveBeeClass).toBe('B4')

    const storage = evaluateSlurryStorageCapacity({
      holdingName: 'Hof-1',
      monthlySlurryAndWashM3: 250,
      openLagoonSurfaceSqm: 500,
      monthlyRainfallMm: 80,
      totalTankCapacityM3: 1500,
      freeboardCm: 12,
      livestockDensityGvPerHa: 3.4,
      isLandlessHolding: false,
      tankWallHeightCm: 400,
    })
    expect(storage.requiredMonthsDueV).toBe(9)
    expect(storage.dueVCompliant).toBe(false)
    expect(storage.freeboardSafe).toBe(false)

    const cow = evaluateTransitionCowDcad({
      groupName: 'Dry-1',
      rationSodiumPctDm: 0.12,
      rationPotassiumPctDm: 1.0,
      rationChloridePctDm: 0.85,
      rationSulfurPctDm: 0.35,
      meanBloodBhbMmolL: 1.6,
      bodyConditionScore1To5: 4.0,
    })
    expect(cow.dcadMeqPerKgDm).toBeLessThan(-50)
    expect(cow.milkFeverRisk).toBe('low')
    expect(cow.ketosisStatus).toBe('subclinical_ketosis')
    expect(cow.bcsAlert).toBe(true)

    const tank = evaluateFuelTankAwsv({
      tankId: 'T-01',
      dieselVolumeLiters: 12_000,
      doubleWalledWithLeakDetector: false,
      retentionBundVolumeLiters: 8000,
      waterProtectionZone: 'III',
      installation: 'underground',
      monthsSinceExpertInspection: 36,
      adBlueStorageTempC: -12,
    })
    expect(tank.awsvCompliant).toBe(false)
    expect(tank.inspectionOverdue).toBe(true)
    expect(tank.adBlueFrostRisk).toBe(true)
  })

  it('audits RFC 8594 policy sunsets, upgraded Herding/Flights/Team UIs, and OpenAPI/SDK sync', () => {
    const sunsets = auditRegulatoryPolicySunsets(Date.parse('2026-07-01T00:00:00Z'))
    expect(sunsets.total).toBeGreaterThanOrEqual(4)
    expect(sunsets.enforcedOrSunsetCount).toBeGreaterThanOrEqual(2)
    // The audit fails only on rules it cannot read, never on a deadline that has passed.
    expect(regulatorySunsetRuleProblems()).toEqual([])
    expect(regulatorySunsetRuleProblems([
      { policyId: 'garbled', title: 'x', sunsetAt: 'soon', successorUrl: 'https://example.org' },
      { policyId: 'backwards', title: 'x', deprecationAt: '2027-01-01T00:00:00Z', sunsetAt: '2026-01-01T00:00:00Z', successorUrl: 'https://example.org' },
    ] as never)).toEqual(['garbled: a date does not parse', 'backwards: deprecation, enforcement and sunset are out of order'])

    const herdingView = readFileSync(resolve(process.cwd(), 'resources/views/dashboard/herding.stx'), 'utf8')
    expect(herdingView).toContain('{t:herdingConsole.readinessTitle}')

    const flightsView = readFileSync(resolve(process.cwd(), 'resources/views/dashboard/flights.stx'), 'utf8')
    expect(flightsView).toContain('{t:flights.readinessTitle}')

    const teamView = readFileSync(resolve(process.cwd(), 'resources/views/dashboard/team.stx'), 'utf8')
    expect(teamView).toContain('{t:teamConsole.zeroTrustTitle}')

    const spec = buildOpenApi31Spec('https://openfarm.ing') as { paths: Record<string, unknown> }
    expect(spec.paths['/api/agronomy/thermal-inversion']).toBeDefined()
    expect(spec.paths['/api/agronomy/bee-protection']).toBeDefined()
    expect(spec.paths['/api/security/detached-jws']).toBeDefined()
    expect(spec.paths['/api/security/policy-sunsets']).toBeDefined()

    const sdkSource = generateTypeScriptSdkSource()
    expect(sdkSource).toContain('/api/herding/transition-cow')
    expect(sdkSource).toContain('/api/fleet/fuel-tank-awsv')
  })
})
