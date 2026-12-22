import { describe, expect, it } from 'bun:test'
import { evaluateColdChainReefer } from '../../app/Support/agronomy/cold-chain-reefer'
import { evaluateCoverCropBiology } from '../../app/Support/agronomy/cover-crop-biology'
import { evaluateDecarbonizationScope3 } from '../../app/Support/agronomy/decarbonization-scope3'
import { evaluateGrainHedging } from '../../app/Support/agronomy/grain-hedging'
import { evaluateMycotoxinGuard } from '../../app/Support/agronomy/mycotoxin-guard'
import { evaluateWeedThreshold } from '../../app/Support/agronomy/weed-threshold'
import { evaluatePumpHydraulics } from '../../app/Support/fleet/pump-hydraulics'
import { evaluateForageBalance } from '../../app/Support/herding/forage-balance'
import { evaluateSwineWelfare } from '../../app/Support/herding/swine-welfare'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { lockHoldingCommitment, revealHoldingCommitment } from '../../app/Support/security/commit-reveal-lock'
import { signEdgeEntitlement, verifyEdgeEntitlement } from '../../app/Support/security/edge-entitlements'
import { maskClientIp, recordHoldingAudit } from '../../app/Support/security/holding-audit'
import { evaluateInsuranceActuarialPosture } from '../../app/Support/security/insurance-actuarial'
import { buildHoldingAuditMerkleAnchor, createInclusionProof, verifyInclusionProof } from '../../app/Support/security/merkle-audit'
import { evaluateHoldingIpAccess, evaluateLoginAnomaly, ipMatchesCidr, resolveRightmostUntrustedIp } from '../../app/Support/security/network-threat-guard'

describe('Wave 14 Merkle Proofs, Network Threat Guard, Swine, Cold-Chain, Hydraulics & Hedging', () => {
  it('defends against X-Forwarded-For spoofing, matches CIDRs, and detects spray/impossible travel', () => {
    expect(ipMatchesCidr('198.51.100.42', '198.51.100.0/24')).toBe(true)
    expect(ipMatchesCidr('::ffff:10.0.1.9', '10.0.0.0/8')).toBe(true)

    // Spoofed leftmost header (1.1.1.1) followed by real client (203.0.113.55) and trusted proxy (10.0.0.4)
    expect(resolveRightmostUntrustedIp('1.1.1.1, 203.0.113.55, 10.0.0.4')).toBe('203.0.113.55')
    expect(maskClientIp('1.1.1.1, 203.0.113.55, 10.0.0.4')).toBe('203.0.113.0/24')

    const denied = evaluateHoldingIpAccess({
      clientIp: '203.0.113.55',
      allowCidrs: ['198.51.100.0/24'],
    })
    expect(denied.allowed).toBe(false)

    const threat = evaluateLoginAnomaly({
      distinctAccountsFailedByIp15m: 6,
      distinctIpsFailedForAccount15m: 1,
      prevLat: 52.52,
      prevLon: 13.4,
      currLat: 40.71,
      currLon: -74.0,
      minutesBetweenLogins: 25,
    })
    expect(threat.passwordSprayDetected).toBe(true)
    expect(threat.impossibleTravelDetected).toBe(true)
    expect(threat.action).toBe('block')
  })

  it('builds verifiable SHA-256 Merkle inclusion proofs, signs offline Ed25519 entitlements, locks commit-reveal, and scores insurance resilience', () => {
    const items = ['spray-1', 'spray-2', 'spray-3', 'spray-4']
    const proof = createInclusionProof(items, 2)
    expect(verifyInclusionProof('spray-3', proof)).toBe(true)
    expect(verifyInclusionProof('spray-tampered', proof)).toBe(false)

    const farmId = 91401
    recordHoldingAudit(farmId, { actor: 'farmer-1', action: 'wave14.check', target: 'parcel-1', outcome: 'allow' })
    const anchor = buildHoldingAuditMerkleAnchor(farmId)
    expect(anchor.leafCount).toBeGreaterThanOrEqual(1)
    expect(anchor.root.length).toBe(64)

    const now = 1_780_000_000_000
    const token = signEdgeEntitlement({
      farmId,
      hardwareId: 'dock-east-04',
      tier: 'enterprise',
      features: ['herding', 'night_thermal'],
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 60 * 86_400_000).toISOString(),
      issuer: 'openfarm.ing',
    })
    expect(verifyEdgeEntitlement(token, { expectedHardwareId: 'dock-east-04', requiredFeature: 'herding', nowMs: now + 1000 }).valid).toBe(true)
    expect(verifyEdgeEntitlement(token, { expectedHardwareId: 'dock-wrong', nowMs: now + 1000 }).valid).toBe(false)

    const locked = lockHoldingCommitment({
      farmId,
      label: 'Autumn Wheat Bid',
      category: 'sealed_tender',
      payload: { tonnes: 200, eurPerTonne: 238 },
      actor: 'farmer-1',
    })
    const okReveal = revealHoldingCommitment({
      farmId,
      commitmentId: locked.record.id,
      saltHex: locked.saltHex,
      payload: { tonnes: 200, eurPerTonne: 238 },
      actor: 'farmer-1',
    })
    expect(okReveal.valid).toBe(true)

    const insurance = evaluateInsuranceActuarialPosture({
      farmId,
      annualPremiumEur: 15_000,
      perimeterFusionActive: true,
      hashChainedAuditVerified: true,
      mtlsDockPinningEnabled: true,
      canBusReadOnlyDiode: true,
      loneWorkerDeadManEnabled: true,
      wildfireMonitoringActive: true,
      biosecurityLockActive: true,
      coldStorageTelemetryActive: true,
      floodPumpsRedundant: true,
      offlineIslandBackupReady: true,
    })
    expect(insurance.grade).toBe('AAA')
    expect(insurance.estimatedDiscountPct).toBe(18)
    expect(insurance.estimatedAnnualSavingsEur).toBe(2700)
  })

  it('evaluates Scope 3 decarbonization, EN 12830 reefer cold-chain MKT, and EU 2023/915 grain mycotoxins', () => {
    const decarb = evaluateDecarbonizationScope3({
      commodity: 'wheat_tonnes',
      annualOutputTonnes: 1000,
      dieselLitersPerYear: 25_000,
      hvo100SharePct: 80,
      electricTractorKwhPerYear: 10_000,
      gridEmissionFactorGCo2PerKwh: 120,
      syntheticNitrogenKgPerYear: 15_000,
      entericMethaneTonnesCo2e: 0,
      purchasedFeedScope3TonnesCo2e: 0,
      processorBonusEurPerTonne: 15,
    })
    expect(decarb.hvo100SavingsTonnesCo2e).toBeGreaterThan(40)
    expect(decarb.eligibleForLowCarbonBonus).toBe(true)
    expect(decarb.estimatedProcessorBonusEur).toBe(15_000)

    const reefer = evaluateColdChainReefer({
      product: 'raw_milk',
      tempSamplesC: [4.0, 5.5, 9.2, 10.6, 10.1, 8.8],
      sampleIntervalMinutes: 20,
    })
    expect(reefer.quarantineRequired).toBe(true)
    expect(reefer.status).toBe('quarantine_haccp')
    expect(reefer.meanKineticTempC).toBeGreaterThan(7)

    const myco = evaluateMycotoxinGuard({
      commodity: 'milling_wheat',
      precedingCropIsMaize: true,
      noTillResidueOnSurface: true,
      floweringRainfallMm: 38,
      measuredDonUgPerKg: 1350,
      ergotSclerotiaGramsPerKg: 0.35,
    })
    expect(myco.fusariumPreHarvestRisk).toBe('high')
    expect(myco.eu2023915Compliant).toBe(false)
    expect(myco.siloAction).toBe('divert_feed_or_reject')
  })

  it('evaluates IPM weed thresholds, GAEC 6 cover crops, MATIF grain hedging, swine welfare, forage balance, pump hydraulics & SDK', () => {
    const weed = evaluateWeedThreshold({
      species: 'blackgrass_alopecurus',
      weedDensityPlantsPerM2: 35,
      cropYieldPotentialTonnesPerHa: 8.5,
      grainPriceEurPerTonne: 230,
      cropBbchStage: 25,
      herbicideResistanceSuspected: true,
      broadcastCostEurPerHa: 82,
      mechanicalHoeCostEurPerHa: 45,
      spotSprayCoveragePct: 30,
    })
    expect(weed.thresholdExceeded).toBe(true)
    expect(weed.recommendedStrategy).toBe('camera_mechanical_hoe')
    // No weeds and a free hoe pass: still nothing to treat.
    const clean = evaluateWeedThreshold({
      species: 'chamomile', weedDensityPlantsPerM2: 0, cropYieldPotentialTonnesPerHa: 8.5, grainPriceEurPerTonne: 230,
      cropBbchStage: 25, herbicideResistanceSuspected: false, broadcastCostEurPerHa: 82, mechanicalHoeCostEurPerHa: 0, spotSprayCoveragePct: 30,
    })
    expect(clean.thresholdExceeded).toBe(false)
    expect(clean.recommendedStrategy).toBe('no_treatment_below_threshold')

    const cover = evaluateCoverCropBiology({
      legumeSharePct: 40,
      biomassDryMatterTonnesPerHa: 4.0,
      sowingDateIso: '2026-08-20',
      terminationDateIso: '2027-02-15',
      winterMinTempC: -9,
      frostSensitiveMix: true,
      earthwormsPerM2: 140,
      soilOrganicMatterPct: 3.4,
    })
    expect(cover.gaec6Compliant).toBe(true)
    expect(cover.winterkillLikely).toBe(true)
    expect(cover.soilBiologyGrade).toBe('excellent')
    // A count that cannot be read is refused, never graded healthy.
    expect(() => evaluateCoverCropBiology({ legumeSharePct: 40, biomassDryMatterTonnesPerHa: 4.0, sowingDateIso: '2026-08-20', terminationDateIso: '2027-02-15', winterMinTempC: -9, frostSensitiveMix: true, earthwormsPerM2: Number.NaN, soilOrganicMatterPct: 3.4 })).toThrow(RangeError)

    const hedge = evaluateGrainHedging({
      commodity: 'milling_wheat',
      expectedHarvestTonnes: 500,
      alreadyForwardSoldTonnes: 250,
      proposedNewSaleTonnes: 150,
      matifFuturesEurPerTonne: 245,
      regionalBasisEurPerTonne: -10,
      breakEvenCostEurPerTonne: 195,
      isPreHarvest: true,
      initialMarginPct: 12,
    })
    expect(hedge.washoutOverHedgeRisk).toBe(true)
    expect(hedge.verdict).toBe('block_over_hedged')

    const swine = evaluateSwineWelfare({
      pigCount: 200,
      avgLiveWeightKg: 95,
      usablePenAreaM2: 120,
      nh3Ppm: 24,
      co2Ppm: 3200,
      h2sPpm: 6,
      organicEnrichmentProvided: false,
      strawOrRootingAccess: false,
      schwarzWeissLockVerified: false,
      visitorHoursSinceLastPigContact: 12,
    })
    expect(swine.compliant).toBe(false)
    expect(swine.asfBiosecurityCompliant).toBe(false)
    expect(swine.tailBitingRisk).toBe('high')

    const forage = evaluateForageBalance({
      livestockUnitsGv: 150,
      dmDemandKgPerGvPerDay: 14.5,
      daysUntilSpringTurnout: 160,
      grassSilageTonnesFresh: 300,
      grassSilageDmPct: 35,
      maizeSilageTonnesFresh: 250,
      maizeSilageDmPct: 33,
      hayTonnesFresh: 20,
      storageLossPct: 10,
      marketHayEurPerTonneDm: 195,
    })
    expect(forage.status).toBe('deficit_purchase_now')
    expect(forage.estimatedPurchaseCostEur).toBeGreaterThan(0)

    const burst = evaluatePumpHydraulics({
      flowRateM3PerHour: 82,
      nominalFlowRateM3PerHour: 55,
      dischargePressureBar: 3.8,
      nominalPressureBar: 6.5,
      staticElevationHeadM: 12,
      pipeLengthM: 400,
      pipeInternalDiameterMm: 110,
      electricalInputKw: 22,
    })
    expect(burst.faultDetected).toBe('mainline_pipe_burst')
    expect(burst.emergencyShutoffRecommended).toBe(true)

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('/api/agronomy/cold-chain')
    expect(sdk).toContain('/api/security/merkle-anchor')
    expect(sdk).toContain('/api/fleet/pump-hydraulics')
  })
})
