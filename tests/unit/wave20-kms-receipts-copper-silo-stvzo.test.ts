import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { evaluateCopperFungicideCap } from '../../app/Support/agronomy/copper-fungicide-cap'
import { calcCerealEmcWetBasisPct, evaluateSiloCo2Aeration } from '../../app/Support/agronomy/silo-co2-aeration'
import { evaluateSprayerWashpadPhytobac } from '../../app/Support/agronomy/sprayer-washpad-phytobac'
import { evaluateRoadTransportStvzo } from '../../app/Support/fleet/road-transport-stvzo'
import { evaluateLiverFlukeForecast } from '../../app/Support/herding/liver-fluke-forecast'
import { evaluateSilageFermentation } from '../../app/Support/herding/silage-fermentation-quality'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { evaluateDockCertificateChain, evaluateEdgeClockSkew } from '../../app/Support/security/clock-cert-guard'
import {
  issueHoldingSignedReceipt,
  openHoldingEvidenceEnvelope,
  sealHoldingEvidenceEnvelope,
  verifyHoldingSignedReceipt,
} from '../../app/Support/security/envelope-receipts'

describe('Wave 20 Envelope KMS, Signed Receipts, Clock/Cert Guard, Silage, Copper, Silo CO2, Liver Fluke, StVZO & UI', () => {
  it('seals/opens AES-256-GCM holding envelopes and issues/verifies chained Ed25519 receipts', () => {
    const farmId = 92001
    const env = sealHoldingEvidenceEnvelope({
      farmId,
      plaintext: 'Legal Hold #2026-88 evidence bundle',
      kekId: 'kek-2026-q4',
      resourceLabel: 'incident:88',
    })
    expect(env.kekId).toBe('kek-2026-q4')
    expect(openHoldingEvidenceEnvelope(env)).toBe('Legal Hold #2026-88 evidence bundle')

    const tampered = { ...env, ciphertextBase64: 'AAAA' }
    expect(() => openHoldingEvidenceEnvelope(tampered)).toThrow()

    const r1 = issueHoldingSignedReceipt({
      farmId,
      actor: 'owner@openfarm.ing',
      action: 'legal_hold.freeze',
      target: 'incident:88',
      payload: '{"case":"POL-2026-88"}',
    })
    expect(verifyHoldingSignedReceipt(r1, '{"case":"POL-2026-88"}').valid).toBe(true)
    expect(verifyHoldingSignedReceipt(r1, '{"case":"TAMPERED"}').valid).toBe(false)

    const r2 = issueHoldingSignedReceipt({
      farmId,
      actor: 'owner@openfarm.ing',
      action: 'evidence.export',
      target: 'incident:88',
      payload: '{"manifest":"sha256"}',
    })
    expect(r2.previousReceiptHash).not.toBe('GENESIS')
    expect(verifyHoldingSignedReceipt(r2, '{"manifest":"sha256"}').valid).toBe(true)
  })

  it('guards edge RTC clock skew and validates X.509 PEM certificate chains', () => {
    const now = 1_700_000_000_000
    expect(evaluateEdgeClockSkew({ deviceId: 'dock-1', deviceTimestampMs: now - 1000, referenceNowMs: now }).accepted).toBe(true)
    expect(evaluateEdgeClockSkew({ deviceId: 'dock-1', deviceTimestampMs: now - 15_000, referenceNowMs: now }).direction).toBe('too_old')
    expect(evaluateEdgeClockSkew({ deviceId: 'dock-1', deviceTimestampMs: now + 9_000, referenceNowMs: now }).direction).toBe('too_far_future')

    const badCert = evaluateDockCertificateChain({ leafCertPem: 'INVALID_PEM' })
    expect(badCert.valid).toBe(false)
    expect(badCert.failures.length).toBeGreaterThan(0)
  })

  it('evaluates EU copper fungicide 7-year cap, grain silo CO2 aeration, and Phytobac wash-pad compliance', () => {
    const cuOver = evaluateCopperFungicideCap({
      parcelName: 'Mosel-1',
      crop: 'vineyard',
      scheme: 'bioland_demeter',
      priorSixYearsAppliedKgCuHa: 19.5,
      currentYearAppliedKgCuHa: 2.8,
      plannedNextPassKgCuHa: 0.6,
      topsoilCopperMgPerKg: 48,
    })
    expect(cuOver.passPermitted).toBe(false)
    expect(cuOver.soilAccumulationWarning).toBe(true)

    // 2.2 kg left this year but only 0.5 kg over 7 years: the remedy is the 0.5 kg dose that fits both.
    const sevenYearBound = evaluateCopperFungicideCap({
      parcelName: 'Mosel-2', crop: 'vineyard', scheme: 'eu_standard',
      priorSixYearsAppliedKgCuHa: 25.7, currentYearAppliedKgCuHa: 1.8, plannedNextPassKgCuHa: 1.5, topsoilCopperMgPerKg: 20,
    })
    expect(sevenYearBound.passPermitted).toBe(false)
    expect(sevenYearBound.recommendations[0]).toContain('<= 0.5 kg Cu/ha')
    const followed = evaluateCopperFungicideCap({
      parcelName: 'Mosel-2', crop: 'vineyard', scheme: 'eu_standard',
      priorSixYearsAppliedKgCuHa: 25.7, currentYearAppliedKgCuHa: 1.8, plannedNextPassKgCuHa: 0.5, topsoilCopperMgPerKg: 20,
    })
    expect(followed.passPermitted).toBe(true)

    const siloHot = evaluateSiloCo2Aeration({
      siloId: 'BIN-1',
      headspaceCo2Ppm: 1850,
      grainTempC: 19,
      grainMoisturePct: 15.2,
      ambientTempC: 12,
      ambientRelativeHumidityPct: 60,
    })
    expect(siloHot.spoilageState).toBe('active_spoilage_outbreak')
    expect(siloHot.aerationFanAction).toBe('emergency_turn_and_unload')

    const siloDewHold = evaluateSiloCo2Aeration({
      siloId: 'BIN-2',
      headspaceCo2Ppm: 450,
      grainTempC: 10,
      grainMoisturePct: 13.8,
      ambientTempC: 16,
      ambientRelativeHumidityPct: 85,
    })
    expect(siloDewHold.condensationRisk).toBe(true)
    expect(siloDewHold.aerationFanAction).toBe('hold_condensation_risk')

    // Wheat in 20 C air at 60 % RH settles near 13 % moisture, wet basis.
    expect(calcCerealEmcWetBasisPct(20, 60)).toBeCloseTo(13.17, 1)
    // Warm dry grain, cool dry night air: the fan is recommended.
    const siloCoolNight = evaluateSiloCo2Aeration({
      siloId: 'BIN-3',
      headspaceCo2Ppm: 420,
      grainTempC: 22,
      grainMoisturePct: 14,
      ambientTempC: 12,
      ambientRelativeHumidityPct: 55,
    })
    expect(siloCoolNight.rewettingRisk).toBe(false)
    expect(siloCoolNight.condensationRisk).toBe(false)
    expect(siloCoolNight.aerationFanAction).toBe('run_cooling_fan')

    const washFail = evaluateSprayerWashpadPhytobac({
      facilityName: 'Yard-Pad',
      annualRinsateLiters: 6000,
      substrateVolumeM3: 3.0,
      substrateMoisturePct: 48,
      hasRainRoofCover: false,
      stormDrainIsolated: false,
      inFieldTripleRinsePerformed: false,
    })
    expect(washFail.whgCompliant).toBe(false)
    expect(washFail.violations.length).toBe(3)
  })

  it('evaluates silage fermentation, Ollerenshaw liver-fluke forecast, and StVZO road transport', () => {
    const badSilage = evaluateSilageFermentation({
      clampOrLotId: 'BALE-12',
      forageType: 'baled_haylage',
      dryMatterPct: 48,
      ph: 5.6,
      nh3NPercentOfTotalN: 12.5,
      butyricAcidGPerKgDm: 6.0,
      lacticToAceticRatio: 1.2,
      yeastLog10CfuPerG: 6.2,
      clampFaceTempDeltaC: 8.5,
    })
    expect(badSilage.clostridiaRisk).toBe(true)
    expect(badSilage.listeriaRisk).toBe(true)
    expect(badSilage.feedOutSafe).toBe(false)

    const flukeHigh = evaluateLiverFlukeForecast({
      pastureName: 'Wet-Bottom',
      monthlyRainfallMm: 140,
      monthlyEvapotranspirationMm: 45,
      rainDaysPerMonth: 18,
      meanTempC: 16,
      standingWaterOrDitchMarginPresent: true,
      species: 'sheep',
    })
    expect(flukeHigh.flukeRiskLevel).toBe('acute_outbreak_risk')

    const stvzoFail = evaluateRoadTransportStvzo({
      combinationLabel: 'Combine-Harvester',
      grossWeightTonnes: 42.5,
      heaviestSingleAxleTonnes: 12.2,
      widthMeters: 3.65,
      heightMeters: 4.15,
      lengthMeters: 16.0,
      maxDesignSpeedKmh: 40,
      hasSection70ExemptionPermit: false,
      warningBoardsAndBeaconActive: false,
    })
    expect(stvzoFail.roadLegal).toBe(false)
    expect(stvzoFail.requiresSection70Permit).toBe(true)
    expect(stvzoFail.requiresEscortVehicle).toBe(true)
    expect(stvzoFail.violations.length).toBe(6)
  })

  it('verifies Detections and Capabilities live UI upgrades and OpenAPI/SDK sync', () => {
    const detView = readFileSync(resolve(process.cwd(), 'resources/views/dashboard/detections.stx'), 'utf8')
    expect(detView).toContain('{t:detections.complianceTitle}')
    expect(detView).toContain('{t:detections.activeLocks}')

    const capView = readFileSync(resolve(process.cwd(), 'resources/views/dashboard/capabilities.stx'), 'utf8')
    expect(capView).toContain('{t:capabilities.summaryTitle}')
    expect(capView).toContain('{t:capabilities.activeOffered}')

    const spec = buildOpenApi31Spec('https://openfarm.ing') as { paths: Record<string, unknown> }
    expect(spec.paths['/api/agronomy/copper-cap']).toBeDefined()
    expect(spec.paths['/api/agronomy/silo-co2']).toBeDefined()
    expect(spec.paths['/api/security/envelope-kms']).toBeDefined()
    expect(spec.paths['/api/security/signed-receipt']).toBeDefined()
    expect(spec.paths['/api/fleet/road-transport']).toBeDefined()

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('/api/herding/silage-fermentation')
    expect(sdk).toContain('/api/herding/liver-fluke')
  })
})
