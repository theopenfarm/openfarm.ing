import { describe, expect, it } from 'bun:test'
import { evaluateRetentionSweep } from '../../app/Jobs/RunRetentionSweep'
import { evaluateColdStorageTuber } from '../../app/Support/agronomy/cold-storage-tuber'
import { evaluateCompostAndBiochar } from '../../app/Support/agronomy/compost-biochar'
import { evaluateFloodHydrology } from '../../app/Support/agronomy/flood-hydrology'
import { evaluateIrrigationSalinity } from '../../app/Support/agronomy/irrigation-salinity'
import { evaluateSeedPassport } from '../../app/Support/agronomy/seed-passport'
import { evaluateSoilCompaction } from '../../app/Support/agronomy/soil-compaction'
import { computeMachineryRingSettlement } from '../../app/Support/fleet/machinery-ring'
import { evaluateMicrogridAgriPv } from '../../app/Support/fleet/microgrid-agripv'
import { evaluatePoultryWelfare } from '../../app/Support/herding/poultry-welfare'
import { buildSignedHoldingWebhook, isBlockedSsrfHost, validateOutboundWebhookDns } from '../../app/Support/integrations/webhooks'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { listHoldingAiDecisions, recordAiActDecision, reviewAiActDecision, summarizeAiActGovernance } from '../../app/Support/security/ai-act-ledger'
import {
  approveHoldingBreakGlass,
  evaluateHoldingEgressDlp,
  evaluateMfaStepUpPosture,
  isHoldingBreakGlassActive,
  requestHoldingBreakGlass,
  revokeHoldingBreakGlass,
} from '../../app/Support/security/breakglass-dlp'
import { exportHoldingConsentProof, exportHoldingSiemFeed, recordHoldingConsent, verifyHoldingConsentState } from '../../app/Support/security/consent-siem'
import { evaluateAgriculturalLaborSafety, evaluateLoneWorkerCheckIns, startLoneWorkerSession } from '../../app/Support/security/lone-worker-safety'
import { consumeHoldingQuota, evaluatePlatformSlo, getHoldingQuotaSnapshot } from '../../app/Support/security/slo-quota'

describe('Wave 13 Resilience, Governance, Agronomy & Security Suite', () => {
  it('blocks SSRF IPv6-mapped, CGNAT, integer IP, and DNS-rebinding webhook targets and signs RFC 9421 headers', async () => {
    expect(isBlockedSsrfHost('::ffff:127.0.0.1')).toBe(true)
    expect(isBlockedSsrfHost('100.64.12.9')).toBe(true)
    expect(isBlockedSsrfHost('2130706433')).toBe(true)
    expect(isBlockedSsrfHost('hooks.example.de')).toBe(false)

    const rebind = await validateOutboundWebhookDns('https://rebind.example.de/hook', async () => ['169.254.169.254'])
    expect(rebind.safe).toBe(false)
    expect(rebind.reason).toContain('blocked private or internal network')
    expect(rebind.reason).not.toContain('169.254.169.254')

    const clean = await validateOutboundWebhookDns('https://hooks.example.de/farm', async () => ['93.184.216.34'])
    expect(clean.safe).toBe(true)

    const signed = buildSignedHoldingWebhook(
      { url: 'https://hooks.example.de/farm', secret: 'whsec_test_123', previousSecret: null },
      'emergency.halt',
      { field: 'Nordfeld' },
    )
    expect(signed.safe).toBe(true)
    expect(signed.headers['Content-Digest']).toStartWith('sha-256=:')
    expect(signed.headers['Signature-Input']).toContain('"@method" "@path" "content-digest"')
    expect(signed.headers.Signature).toStartWith('sig1=:')
  })

  it('evaluates soil compaction trafficability, BioAbfV compost/biochar, and CA potato storage', () => {
    const wetClay = evaluateSoilCompaction({
      wheelLoadKn: 65,
      tirePressureBar: 2.4,
      tireWidthMm: 520,
      soilTexture: 'clay',
      soilMoisturePctFieldCapacity: 98,
      passesCount: 3,
    })
    expect(wetClay.status).toBe('block_heavy_machinery')
    expect(wetClay.estimatedYieldPenaltyPct).toBeGreaterThan(0)

    const compost = evaluateCompostAndBiochar({
      carbonPct: 36,
      nitrogenPct: 1.3,
      moisturePct: 55,
      peakCoreTempC: 66,
      daysAbove55C: 16,
      daysAbove65C: 8,
      biocharDryTonnes: 10,
      biocharOrganicCarbonPct: 80,
      biocharHToCorgMolarRatio: 0.45,
    })
    expect(compost.bioAbfvHygienized).toBe(true)
    expect(compost.biocharEbcEligible).toBe(true)
    expect(compost.durableCo2eTonnes).toBeGreaterThan(20)

    const chipsStore = evaluateColdStorageTuber({
      cropUse: 'processing_chips',
      stage: 'cooling_ramp',
      storeTempC: 5.5,
      coolingRateCPerDay: 0.9,
      relativeHumidityPct: 95,
      co2Ppm: 3600,
      roofSurfaceTempC: 5.7,
      daysSinceSproutTreatment: 30,
    })
    expect(chipsStore.status).toBe('critical')
    expect(chipsStore.sweeteningAcrylamideRisk).toBe(true)
    expect(chipsStore.co2BlackheartRisk).toBe(true)
  })

  it('validates EU 2016/2031 seed passports, SCS-CN flash-flood evacuation, and FAO-29 irrigation salinity', () => {
    const blockedSeed = evaluateSeedPassport({
      botanicalName: 'Solanum tuberosum',
      memberStateRegistration: 'DE-NI-5521',
      traceabilityLotCode: 'POT-2026-09',
      originCountryIso2: 'DE',
      seedCategory: 'nachbau_farm_saved',
      germinationPct: 92,
      purityPct: 98,
      nominalTkwGrams: 45,
      measuredTkwGrams: 50,
      targetPlantsPerM2: 300,
      quarantinePestFlags: ['Ralstonia solanacearum'],
      stvNachbauDeclared: false,
    })
    expect(blockedSeed.passportValid).toBe(true)
    expect(blockedSeed.quarantineClear).toBe(false)
    expect(blockedSeed.nachbauCompliant).toBe(false)

    const flood = evaluateFloodHydrology({
      catchmentHectares: 120,
      forecastRainfallMm24h: 82,
      soilGroup: 'D',
      antecedentMoisture: 'AMC_III_WET',
      riverGaugeCm: 485,
      leveeCrestCm: 500,
      riverRiseCmPerHour: 5,
      livestockPresentInFloodplain: true,
      polderPumpsOnline: 1,
      polderPumpsRequired: 2,
    })
    expect(flood.alertLevel).toBe('evacuate_paddocks')
    expect(flood.evacuateLivestock).toBe(true)
    expect(flood.polderPumpReady).toBe(false)
    expect(flood.breachEtaHours).toBe(3)

    const saline = evaluateIrrigationSalinity({
      ecwDsPerM: 0.4,
      naMeqPerL: 12,
      caMeqPerL: 1.5,
      mgMeqPerL: 0.5,
      cropThresholdEceDsPerM: 1.8,
      waterPh: 8.2,
      ironMgPerL: 2.1,
      bicarbonateMeqPerL: 4.0,
      suspendedSolidsMgPerL: 120,
    })
    expect(saline.infiltrationRisk).toBe('severe')
    expect(saline.emitterFoulingRisk).toBe('severe')
    expect(saline.overallStatus).toBe('restricted')
  })

  it('evaluates EU 2007/43 poultry welfare, DIN SPEC 91434 Agri-PV microgrid, and Maschinenring settlement', () => {
    const poultry = evaluatePoultryWelfare({
      productionType: 'broiler',
      birdCount: 20_000,
      avgLiveWeightKg: 2.2,
      usableFloorAreaM2: 1000,
      nh3Ppm: 25,
      co2Ppm: 3400,
      litterMoisturePct: 44,
      cumulativeMortalityPct: 2.1,
      flockAgeDays: 35,
      automatedClimateControl: true,
      hpaiHousingOrderActive: true,
      popHolesOpen: true,
    })
    expect(poultry.compliant).toBe(false)
    expect(poultry.hpaiOrderBreach).toBe(true)
    expect(poultry.footpadDermatitisRisk).toBe('high')

    // TierSchNutztV §19: 33 kg/m^2, up to 39 only when notified 15 days ahead, never above 39.
    const barn = { productionType: 'broiler' as const, birdCount: 18_000, usableFloorAreaM2: 1000, nh3Ppm: 10, co2Ppm: 1800, litterMoisturePct: 20, cumulativeMortalityPct: 1.5, flockAgeDays: 35, automatedClimateControl: true, hpaiHousingOrderActive: false, popHolesOpen: false }
    const unnotified = evaluatePoultryWelfare({ ...barn, avgLiveWeightKg: 2.0 })
    expect(unnotified.stockingDensityKgPerM2).toBe(36)
    expect(unnotified.maxAllowedDensityKgPerM2).toBe(33)
    expect(unnotified.compliant).toBe(false)
    expect(evaluatePoultryWelfare({ ...barn, avgLiveWeightKg: 2.0, densityNotified: true }).compliant).toBe(true)
    const overCeiling = evaluatePoultryWelfare({ ...barn, avgLiveWeightKg: 2.25, densityNotified: true, cumulativeMortalityPct: 0.5 })
    expect(overCeiling.maxAllowedDensityKgPerM2).toBe(39)
    expect(overCeiling.compliant).toBe(false)
    // Under 1600 g, the three-cycle average may not exceed 35 kg/m^2.
    const light = { ...barn, birdCount: 24_000, avgLiveWeightKg: 1.5, densityNotified: true }
    expect(evaluatePoultryWelfare({ ...light, previousCycleDensitiesKgPerM2: [36, 36] }).compliant).toBe(false)
    expect(evaluatePoultryWelfare({ ...light, previousCycleDensitiesKgPerM2: [33, 34] }).compliant).toBe(true)
    // Fewer than 500 broilers, or an organic flock, is outside §19.
    expect(evaluatePoultryWelfare({ ...barn, birdCount: 400, usableFloorAreaM2: 20, avgLiveWeightKg: 2.0 }).compliant).toBe(true)
    expect(evaluatePoultryWelfare({ ...barn, avgLiveWeightKg: 2.0, extensiveOrOrganic: true }).compliant).toBe(true)

    const gridNeg = evaluateMicrogridAgriPv({
      agriPvCategory: 'cat1_elevated',
      totalParcelHa: 10,
      pvFootprintLossHa: 0.8,
      referenceCropYieldPct: 82,
      solarGenerationKw: 220,
      biogasChpKw: 60,
      farmLoadKw: 90,
      batterySocPct: 40,
      batteryMaxChargeKw: 80,
      batteryMaxDischargeKw: 80,
      gridPeakCapKw: 100,
      epexSpotEurPerMwh: -18,
      coldStorePreCoolHeadroomKw: 40,
    })
    expect(gridNeg.dinSpec91434Compliant).toBe(true)
    expect(gridNeg.negativePriceArbitrageActive).toBe(true)
    expect(gridNeg.batterySetPointKw).toBe(80)
    expect(gridNeg.coldStoreBoostKw).toBe(40)

    const billing = computeMachineryRingSettlement({
      providerHoldingName: 'Hof Weber',
      recipientHoldingName: 'Gut Nord',
      machineLabel: 'Fendt IDEAL 9',
      unit: 'hectare',
      quantity: 20,
      ktblBaseRateEur: 140,
      operatorHours: 6,
      operatorRateEurPerHour: 35,
      dieselUsedLiters: 300,
      dieselEurPerLiter: 1.5,
      vatRegime: 'ustg_24_flat_rate',
      flatRateVatPct: 7.8,
      workDateIso: '2026-08-12',
    })
    expect(billing.netTotalEur).toBe(3460)
    expect(billing.vatRatePct).toBe(7.8)
    expect(billing.receiptDigestSha256.length).toBe(64)
  })

  it('enforces JIT break-glass dual-approval, MFA step-up, egress DLP, AI Act HITL, GDPR consent, SIEM, lone worker, retention & SDK', () => {
    const farmId = 91301
    const now = 1_780_000_000_000
    const req = requestHoldingBreakGlass({
      farmId,
      actorId: 'farmer-anna',
      scope: 'emergency_halt_override',
      reason: 'Storm power recovery at north dock',
      ticketId: 'INC-913',
      ttlSeconds: 600,
      requireDualApproval: true,
      nowMs: now,
    })
    expect(req.ok).toBe(true)
    if (!req.ok) return

    const selfApp = approveHoldingBreakGlass(farmId, req.grant.id, 'farmer-anna', now + 1000)
    expect(selfApp.ok).toBe(false)

    const peerApp = approveHoldingBreakGlass(farmId, req.grant.id, 'deputy-max', now + 2000)
    expect(peerApp.ok).toBe(true)
    expect(isHoldingBreakGlassActive(farmId, 'farmer-anna', 'emergency_halt_override', now + 3000)).toBe(true)

    const posture = evaluateMfaStepUpPosture({
      farmId,
      actorId: 'farmer-anna',
      action: 'emergency_halt_override',
      hasTotpEnrolled: false,
      hasPasskeyEnrolled: false,
      recentStepUpVerified: false,
      nowMs: now + 3000,
    })
    expect(posture.satisfied).toBe(true)
    expect(posture.satisfiedBy).toBe('break_glass')

    revokeHoldingBreakGlass(farmId, req.grant.id, 'admin-root', now + 4000)
    expect(isHoldingBreakGlassActive(farmId, 'farmer-anna', 'emergency_halt_override', now + 5000)).toBe(false)

    const dlp = evaluateHoldingEgressDlp({
      destination: 'insurer_api',
      maxAllowedLevel: 'confidential',
      allowRedaction: true,
      payload: { yieldTonnes: 8.4, ownerEmail: 'anna@hof.de', c2_channel_key: 'top-secret' },
    })
    expect(dlp.allowed).toBe(true)
    expect((dlp.redactedPayload as Record<string, unknown>).ownerEmail).toBe('[REDACTED:restricted_pii]')

    const aiRec = recordAiActDecision({
      farmId,
      modelId: 'predator-detector',
      modelVersion: '5.1',
      domain: 'predator_detection',
      riskTier: 'high_risk',
      inputFeatures: { thermalTempC: 38.4, canines: 1 },
      confidence: 0.92,
      sensorAgeMinutes: 2,
      recommendation: 'Activate acoustic wolf deterrence on Zone A',
    })
    expect(aiRec.status).toBe('pending_human_review')
    const reviewed = reviewAiActDecision({ farmId, decisionId: aiRec.id, reviewer: 'farmer-anna', verdict: 'approved' })
    expect(reviewed.ok).toBe(true)
    expect(listHoldingAiDecisions(farmId).length).toBeGreaterThanOrEqual(1)
    expect(summarizeAiActGovernance(farmId).compliant).toBe(true)

    recordHoldingConsent({
      farmId,
      subjectId: 'neighbor-west',
      purpose: 'camera_perimeter',
      policyVersion: '2026.1',
      policyTextHash: 'sha256:v1',
      granted: true,
    })
    expect(verifyHoldingConsentState(farmId, 'neighbor-west', 'camera_perimeter', '2026.1').consented).toBe(true)
    const proof = exportHoldingConsentProof(farmId, 'neighbor-west', 'signing-secret')
    expect(proof.signature.length).toBe(64)

    const ocsf = exportHoldingSiemFeed(farmId, 'ocsf', 20)
    expect(ocsf.count).toBeGreaterThan(0)
    expect(ocsf.payload).toContain('OpenFarming')
    const cef = exportHoldingSiemFeed(farmId, 'cef', 20)
    expect(cef.payload).toContain('CEF:0|OpenFarming|FarmGuard|1.0|')

    const badSolo = startLoneWorkerSession({
      farmId,
      workerId: 'worker-1',
      taskType: 'slurry_pit_work',
      locationLabel: 'Lagoon 2',
      ropsAndPtoChecked: true,
      gasMonitorActive: false,
      nowMs: now,
    })
    expect(badSolo.ok).toBe(false)

    const okSolo = startLoneWorkerSession({
      farmId,
      workerId: 'worker-1',
      taskType: 'forestry_chainsaw',
      locationLabel: 'Spruce Block 4',
      checkInIntervalMinutes: 15,
      ropsAndPtoChecked: true,
      nowMs: now,
    })
    expect(okSolo.ok).toBe(true)
    const overdue = evaluateLoneWorkerCheckIns(farmId, now + 20 * 60_000)
    expect(overdue.overdueSessions.length).toBeGreaterThanOrEqual(1)

    const labor = evaluateAgriculturalLaborSafety({ hoursWorkedToday: 11.5, hoursRestSinceLastShift: 9, wbgtTempC: 31 })
    expect(labor.compliant).toBe(false)
    expect(labor.recommendedRestMinutesPerHour).toBe(30)

    const slo = evaluatePlatformSlo({ totalRequests: 1000, errorRequests: 20, targetAvailabilityPct: 99.9 })
    expect(slo.alertState).toBe('exhausted')
    const quota = consumeHoldingQuota(farmId, 'api_requests', 5, now)
    expect(quota.allowed).toBe(true)
    expect(getHoldingQuotaSnapshot(farmId, now).api_requests!.used).toBeGreaterThanOrEqual(5)

    const sweep = evaluateRetentionSweep([
      { id: 'clip-old', category: 'security_clip', createdAt: '2026-01-01T00:00:00.000Z', legalHold: false },
      { id: 'clip-held', category: 'security_clip', createdAt: '2026-01-01T00:00:00.000Z', legalHold: true },
      { id: 'spray-new', category: 'spray_record', createdAt: '2026-12-01T00:00:00.000Z', legalHold: false },
    ], Date.parse('2026-12-17T00:00:00.000Z'))
    expect(sweep.purgeIds).toEqual(['clip-old'])
    expect(sweep.heldLegalIds).toEqual(['clip-held'])
    expect(sweep.retainStatutoryIds).toEqual(['spray-new'])

    // Verify auto-generated TypeScript SDK includes Wave 13 endpoints
    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('/api/agronomy/soil-compaction')
    expect(sdk).toContain('/api/security/siem/export')
    expect(sdk).toContain('/api/fleet/microgrid-agripv')
  })
})
