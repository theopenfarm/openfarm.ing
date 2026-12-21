import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { evaluateBiodiversityHedgerow } from '../../app/Support/agronomy/biodiversity-hedgerow'
import { evaluateFarmSuccessionDscr } from '../../app/Support/agronomy/farm-succession-dscr'
import { evaluateGypsumLime } from '../../app/Support/agronomy/gypsum-lime'
import { evaluateManureSeparator } from '../../app/Support/agronomy/manure-separator'
import { evaluateSoftFruitTunnel } from '../../app/Support/agronomy/soft-fruit-tunnel'
import { evaluateBatterySwapPlan } from '../../app/Support/fleet/battery-swap-planner'
import { evaluateFGasCompliance } from '../../app/Support/fleet/fgas-refrigerant'
import { evaluateCalfColostrum } from '../../app/Support/herding/calf-colostrum'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { protectCooperativeBenchmarks } from '../../app/Support/security/coop-privacy'
import { attestArtifactSlsa, buildProjectCycloneDxSbom, verifyArtifactSlsa } from '../../app/Support/security/cra-sbom-slsa'
import {
  isHoldingLeaseActive,
  issueHoldingSecretLease,
  openHoldingAeadToken,
  revokeHoldingLeasesByPrefix,
  sealHoldingAeadToken,
  validateOutboundRedirectHop,
} from '../../app/Support/security/lease-ssrf'

describe('Wave 17 CRA SBOM, SLSA Provenance, K-Anonymity, Leases, F-Gas, Calf Colostrum, Succession & Dashboards', () => {
  it('builds CycloneDX 1.5 SBOM, verifies SLSA v1.0 provenance, protects k-anonymity, manages leases, blocks SSRF redirects & seals AEAD tokens', () => {
    const sbom = buildProjectCycloneDxSbom()
    expect(sbom.bomFormat).toBe('CycloneDX')
    expect(sbom.specVersion).toBe('1.5')
    expect(sbom.components.length).toBeGreaterThan(0)
    expect(sbom.digestSha256.length).toBe(64)

    const att = attestArtifactSlsa({
      artifactName: 'ofr1-fw.bin',
      artifactContent: 'binary-payload-v1',
      gitCommitSha: 'deadbeef',
    })
    expect(verifyArtifactSlsa({ payloadBase64: att.payloadBase64, signatureBase64: att.signatureBase64, expectedContent: 'binary-payload-v1' }).valid).toBe(true)
    expect(verifyArtifactSlsa({ payloadBase64: att.payloadBase64, signatureBase64: att.signatureBase64, expectedContent: 'tampered' }).valid).toBe(false)

    const coop = protectCooperativeBenchmarks([
      { regionGeohash5: 'u0x8q', metric: 'wheat_t_ha', distinctHoldings: 3, rawAverage: 8.1 },
      { regionGeohash5: 'u0x8r', metric: 'wheat_t_ha', distinctHoldings: 8, rawAverage: 8.4 },
    ], { minK: 5, epsilon: 1.0, sensitivity: 0.25, deterministicU: 0.2 })
    expect(coop.suppressedCount).toBe(1)
    expect(coop.publishedCount).toBe(1)
    expect(coop.buckets[0]!.publishedValue).toBeNull()
    expect(coop.buckets[1]!.publishedValue).not.toBeNull()

    const farmId = 91701
    const now = 1_800_000_000_000
    const lease = issueHoldingSecretLease({ farmId, prefix: 'contractor/harvest', subjectId: 'c1', scope: 'telemetry:write', ttlSeconds: 600, actor: 'owner', nowMs: now })
    expect(isHoldingLeaseActive(farmId, lease.leaseId, now + 1000)).toBe(true)
    expect(revokeHoldingLeasesByPrefix(farmId, 'contractor/', 'owner')).toBeGreaterThanOrEqual(1)
    expect(isHoldingLeaseActive(farmId, lease.leaseId, now + 2000)).toBe(false)

    expect(validateOutboundRedirectHop('https://hooks.example.de/a', 'https://169.254.169.254/latest/meta-data').safe).toBe(false)
    expect(validateOutboundRedirectHop('https://hooks.example.de/a', '/v2/callback').safe).toBe(true)

    expect(() => sealHoldingAeadToken({ farmId, role: 'owner' }, 'short', 'farm:91701', 300, 1_800_000_000)).toThrow()
    const aeadSecret = 'holding-aead-secret-key-32-bytes!'
    const aead = sealHoldingAeadToken({ farmId, role: 'owner' }, aeadSecret, 'farm:91701', 300, 1_800_000_000)
    expect(openHoldingAeadToken(aead, aeadSecret, 'farm:91701', 1_800_000_010).valid).toBe(true)
    expect(openHoldingAeadToken(aead, aeadSecret, 'farm:wrong', 1_800_000_010).valid).toBe(false)
  })

  it('evaluates subsoil gypsum/lime, soft-fruit tunnels, manure separator, BNatSchG §39 biodiversity & farm succession DSCR', () => {
    const sodic = evaluateGypsumLime({ soilTexture: 'clay', subsoilPh: 6.4, exchangeableSodiumPct: 9.5, caToMgRatio: 5, cecMeqPer100g: 22 })
    expect(sodic.sodicityDispersionRisk).toBe(true)
    expect(sodic.recommendedProduct).toBe('agricultural_gypsum_caso4')

    const tunnel = evaluateSoftFruitTunnel({
      crop: 'strawberry',
      tunnelAreaHectares: 3,
      peakDayTempC: 31,
      nightRelativeHumidityPct: 93,
      nightLeafDewHours: 8,
      expectedFlushKgPerHa: 1000,
    })
    expect(tunnel.pollenSterilityHeatAlert).toBe(true)
    expect(tunnel.botrytisRisk).toBe('high')
    expect(tunnel.requiredPickers).toBeGreaterThan(20)

    const sep = evaluateManureSeparator({
      rawSlurryM3: 3000,
      rawDryMatterPct: 9,
      rawTotalNKgPerM3: 4.5,
      rawP2o5KgPerM3: 2.2,
      separatorType: 'decanter_centrifuge',
      holdingPhosphorusSurplusKgP2o5: 4000,
    })
    expect(sep.solidPhosphorusKgP2o5).toBeGreaterThan(4000)
    expect(sep.tankerTripsSaved).toBeGreaterThan(50)

    const bio = evaluateBiodiversityHedgerow({
      arableHectares: 100,
      nonProductiveFlowerStripAndHedgeHa: 3,
      maxDistanceBetweenHabitatsM: 450,
      plannedPruningMonth: 5,
      pruningScope: 'heavy_coppice_or_removal',
    })
    expect(bio.bnatschg39PruningPermitted).toBe(false)
    expect(bio.pollinatorConnectivity).toBe('fragmented_add_stepping_stone')

    const dscr = evaluateFarmSuccessionDscr({
      annualEbitdaEur: 160_000,
      annualDebtPrincipalEur: 70_000,
      totalDebtBalanceEur: 950_000,
      currentInterestRatePct: 4.5,
      annualAltenteilAnnuityEur: 30_000,
      annualFamilyLivingDrawEur: 45_000,
    })
    expect(dscr.altenteilSustainable).toBe(false)
    expect(dscr.bankableStatus).toBe('restructure_before_handover')
  })

  it('evaluates calf colostrum, drone battery-swap staging, EU F-Gas 2024/573, upgraded dashboards & TypeScript SDK', () => {
    const calf = evaluateCalfColostrum({
      calfBirthWeightKg: 42,
      colostrumBrixPct: 16,
      hoursSinceBirthAtFirstFeed: 7,
      firstFeedVolumeLiters: 2.2,
      calfAgeWeeks: 10,
      housedIndividually: true,
      hutchOrPenAreaM2PerCalf: 1.4,
      starterGrainIntakeKgPerDay: 1.8,
    })
    expect(calf.passiveTransferStatus).toBe('failure_risk')
    expect(calf.tierSchNutztVCompliant).toBe(false)
    expect(calf.readyForWeaning).toBe(true)

    const swap = evaluateBatterySwapPlan({
      activeDroneCount: 2,
      flightTimeMinutes: 20,
      swapOverheadMinutes: 4,
      coolDownMinutesBeforeCharge: 15,
      chargeTimeMinutes: 45,
      packCapacityWh: 1000,
      hectaresPerSortie: 12,
      availablePacksTotal: 4,
      availableChargerKw: 4,
    })
    expect(swap.packsSufficient).toBe(false)
    expect(swap.bottleneck).toBe('both_short')

    const fgas = evaluateFGasCompliance({
      refrigerant: 'R404A',
      chargeKg: 20,
      hermeticallySealed: false,
      automaticLeakDetectionInstalled: false,
      monthsSinceLastLeakCheck: 9,
      planningVirginRefill: true,
    })
    expect(fgas.gwpValue).toBe(3922)
    expect(fgas.co2eTonnes).toBe(78.44)
    // Reg. 2024/573 values, not AR6: R449A 1396 (Annex I blend of AR4 values), propane 0.02 (Annex VI).
    const blend = evaluateFGasCompliance({ refrigerant: 'R449A', chargeKg: 10, hermeticallySealed: false, automaticLeakDetectionInstalled: false, monthsSinceLastLeakCheck: 0, planningVirginRefill: false })
    expect(blend.gwpValue).toBe(1396)
    expect(evaluateFGasCompliance({ refrigerant: 'R290_propane', chargeKg: 2, hermeticallySealed: true, automaticLeakDetectionInstalled: false, monthsSinceLastLeakCheck: 0, planningVirginRefill: false }).gwpValue).toBe(0.02)
    expect(fgas.leakCheckOverdue).toBe(true)
    expect(fgas.virginRefillBannedEu2024573).toBe(true)
    expect(fgas.compliant).toBe(false)

    expect(readFileSync(join(process.cwd(), 'resources/views/dashboard/integrations.stx'), 'utf8')).toContain('/api/security/sbom')
    expect(readFileSync(join(process.cwd(), 'resources/views/dashboard/fields.stx'), 'utf8')).toContain('{t:fieldsConsole.ctfTitle}')
    expect(readFileSync(join(process.cwd(), 'resources/views/dashboard/portfolio.stx'), 'utf8')).toContain('copy.portfolioConsole.benchmarkTitle')

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('/api/security/sbom')
    expect(sdk).toContain('/api/fleet/fgas-compliance')
    expect(sdk).toContain('/api/agronomy/succession-dscr')
  })
})
