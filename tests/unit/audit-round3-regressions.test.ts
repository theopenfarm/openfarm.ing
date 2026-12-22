import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluateApiaryAndPollinators } from '../../app/Support/agronomy/apiary-pollinator'
import { evaluateBeeProtectionB1B4 } from '../../app/Support/agronomy/bee-protection-b1b4'
import { evaluateCopperFungicideCap } from '../../app/Support/agronomy/copper-fungicide-cap'
import { evaluateCrcfMrv } from '../../app/Support/agronomy/crcf-mrv'
import { evaluateCropRotation } from '../../app/Support/agronomy/crop-rotation'
import { evaluateCtfTramline } from '../../app/Support/agronomy/ctf-tramline'
import { buildAgriculturalDamageClaim } from '../../app/Support/agronomy/damage-claim'
import { evaluateFarmSuccessionDscr } from '../../app/Support/agronomy/farm-succession-dscr'
import { evaluateFarmVending } from '../../app/Support/agronomy/farm-vending'
import { estimateGapEcoSchemeSubsidies } from '../../app/Support/agronomy/gap-subsidy'
import { calculateGrainDrying } from '../../app/Support/agronomy/grain-drying'
import { evaluateGypsumLime } from '../../app/Support/agronomy/gypsum-lime'
import { evaluateManureSeparator } from '../../app/Support/agronomy/manure-separator'
import { evaluateHerbicideResistanceRisk } from '../../app/Support/agronomy/resistance-guard'
import { computeVariableSeedingPlan } from '../../app/Support/agronomy/seeding-rate'
import { evaluateSiloCo2Aeration } from '../../app/Support/agronomy/silo-co2-aeration'
import { evaluateSlurrySpreadingGate } from '../../app/Support/agronomy/slurry-spreading'
import { evaluateSlurryStorageCapacity } from '../../app/Support/agronomy/slurry-storage-capacity'
import { evaluateSoilLabReport } from '../../app/Support/agronomy/soil-lab'
import { evaluateSoilSensorCalibration } from '../../app/Support/agronomy/soil-sensor-cal'
import { evaluateSpectralZone } from '../../app/Support/agronomy/spectral-indices'
import { evaluateSprayerWashpadPhytobac } from '../../app/Support/agronomy/sprayer-washpad-phytobac'
import { evaluateTankMixPlan } from '../../app/Support/agronomy/tank-mix'
import { evaluateThermalInversionSpray } from '../../app/Support/agronomy/thermal-inversion-spray'
import { evaluateViticultureStatus } from '../../app/Support/agronomy/viticulture'
import { evaluateFGasCompliance } from '../../app/Support/fleet/fgas-refrigerant'
import { evaluateFuelTankAwsv } from '../../app/Support/fleet/fuel-tank-awsv'
import { evaluateNozzleCalibration } from '../../app/Support/fleet/nozzle-calibration'
import { evaluateRoadTransportStvzo } from '../../app/Support/fleet/road-transport-stvzo'
import { evaluateCalfColostrum } from '../../app/Support/herding/calf-colostrum'
import { evaluateLiverFlukeForecast } from '../../app/Support/herding/liver-fluke-forecast'
import { evaluateSilageFermentation } from '../../app/Support/herding/silage-fermentation-quality'
import { evaluateTransitionCowDcad } from '../../app/Support/herding/transition-cow-dcad'
import { validateOutboundWebhookUrl } from '../../app/Support/integrations/webhooks'
import { buildOpenApi31Spec } from '../../app/Support/interoperability'
import { runWithIdempotency } from '../../app/Support/notifications/dispatcher'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { evaluateBarnFireAndLightning } from '../../app/Support/security/barn-fire-lightning'
import { openHoldingEvidenceEnvelope, sealHoldingEvidenceEnvelope } from '../../app/Support/security/envelope-receipts'
import { evaluateFenceEnergizer } from '../../app/Support/security/fence-energizer'
import { mintHoldingMacaroon, verifyHoldingMacaroon } from '../../app/Support/security/macaroon-delegation'
import { evaluateSeasonalCrewCompliance } from '../../app/Support/security/seasonal-crew-compliance'

const ROOT = process.cwd()

describe('Round 3 Audit Regressions: Security, Crypto, Domain, Backend & Frontend', () => {
  it('blocks octal/hex IPv4 and extended IPv6 SSRF bypass vectors', () => {
    expect(validateOutboundWebhookUrl('https://0177.0.0.1/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://0x7f.0.0.1/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://[::ffff:0:127.0.0.1]/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://[fec0::1]/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://[2001:db8::1]/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://user:pass@example.com/hook').safe).toBe(false)
    expect(validateOutboundWebhookUrl('https://hooks.example.org/openfarming').safe).toBe(true)
  })

  it('binds envelope KMS KEK to kekId and enforces holding macaroon scope', () => {
    const sealed = sealHoldingEvidenceEnvelope({
      farmId: 42,
      plaintext: JSON.stringify({ note: 'audit-secret' }),
      kekId: 'kek-2026-a',
    })
    expect(openHoldingEvidenceEnvelope(sealed, { expectedFarmId: 42 })).toContain('audit-secret')
    expect(() => openHoldingEvidenceEnvelope(sealed, { expectedFarmId: 99 })).toThrow(/farmId mismatch/i)
    const tamperedKek = { ...sealed, kekId: 'kek-2026-b' }
    expect(() => openHoldingEvidenceEnvelope(tamperedKek, { expectedFarmId: 42 })).toThrow()

    const mac = mintHoldingMacaroon({
      farmId: 42,
      subject: 'Lohnunternehmen Weber',
      caveats: ['action = prescription:read'],
      expiresInMs: 60 * 60 * 1000,
    })
    expect(verifyHoldingMacaroon(mac, { farmId: 42, action: 'prescription:read' }).valid).toBe(true)
    expect(verifyHoldingMacaroon(mac, { farmId: 43, action: 'prescription:read' }).valid).toBe(false)
  })

  it('fails closed on NaN life-safety telemetry (barn fire, Wolfschutz fence, F-Gas, vending milk, StVZO, AwSV)', () => {
    const barn = evaluateBarnFireAndLightning({
      barnName: 'Heulager-Nord',
      baleCoreTempC: Number.NaN,
      baleMoisturePct: 16,
      hasPvArray: true,
      pvSpdType12Installed: true,
      lightningClass: 'LPS-I',
      daysSinceLightningInspection: 900,
    })
    expect(barn.fireRiskLevel).toBe('imminent_ignition')
    expect(barn.doNotMoveBales).toBe(true)
    expect(barn.lightningCompliant).toBe(false)

    const fence = evaluateFenceEnergizer({
      paddockName: 'Weide-Ost',
      wolfProtectionRequired: true,
      fenceVoltageV: Number.NaN,
      earthRodVoltageV: 120,
      outputEnergyJoules: 4.5,
      leakageCurrentMa: 8,
      fenceLengthKm: 2.5,
    })
    expect(fence.status).not.toBe('compliant')

    const fgas = evaluateFGasCompliance({
      refrigerant: 'R999_UNKNOWN' as any,
      chargeKg: 10,
      hermeticallySealed: false,
      automaticLeakDetectionInstalled: false,
      monthsSinceLastLeakCheck: 2,
      planningVirginRefill: false,
    })
    expect(fgas.compliant).toBe(false)

    const milkVending = evaluateFarmVending({
      chillerTempC: 6.5,
      slots: [{ sku: 'ROHMILCH-1L', category: 'raw_milk_dairy', stockRemaining: 10, restockThreshold: 3, ageGateEnabled: false }],
      expectedCashEur: 120,
      countedCashEur: 120,
    })
    expect(milkVending.chillerColdLockTriggered).toBe(true)

    const stvzo = evaluateRoadTransportStvzo({
      combinationLabel: 'Fendt-724 + Tandem',
      grossWeightTonnes: 38,
      heaviestSingleAxleTonnes: 10.6,
      axleIsDriven: false,
      widthMeters: 2.55,
      heightMeters: 3.9,
      lengthMeters: 17.5,
      maxDesignSpeedKmh: 40,
      hasSection70ExemptionPermit: false,
      warningBoardsAndBeaconActive: true,
    })
    expect(stvzo.roadLegal).toBe(false)

    const awsv = evaluateFuelTankAwsv({
      tankId: 'TANK-DIESEL-1',
      dieselVolumeLiters: 120_000,
      doubleWalledWithLeakDetector: true,
      retentionBundVolumeLiters: 120_000,
      waterProtectionZone: 'III',
      installation: 'above_ground',
      monthsSinceExpertInspection: 24,
      adBlueStorageTempC: 12,
    })
    expect(awsv.awsvCompliant).toBe(false)
  })

  it('enforces regulatory & agronomy correctness across Wave 6-20 engines', () => {
    // Nozzle calibration rejects NaN & single nozzle
    expect(evaluateNozzleCalibration({
      sprayerId: 'SPR-1',
      isoNozzleSize: '03',
      nominalFlowAt3BarLMin: 1.2,
      operatingPressureBar: 3.0,
      measuredNozzleFlowsLMin: [Number.NaN, Number.NaN, Number.NaN],
    }).jkiInspectionPass).toBe(false)

    // Seasonal crew enforces 2026 MiLoG 13.90 floor even if caller sends 0
    const crew = evaluateSeasonalCrewCompliance({
      crewLabel: 'Ernte-Team-A',
      workerCount: 4,
      hoursWorkedPerWorker: 44,
      grossPayPerWorkerEur: 44 * 13.0,
      statutoryMinWageEur: 0,
      monthlyHousingDeductionEur: 150,
      bunkroomTotalSqm: 26,
      toiletCount: 1,
      sharedBunkroom: true,
    })
    expect(crew.compliant).toBe(false)
    expect(crew.statutoryMinWageEur).toBeGreaterThanOrEqual(13.9)

    // EU Copper 7-year cap fails closed on NaN history
    expect(evaluateCopperFungicideCap({
      parcelName: 'Kartoffel-Nord',
      crop: 'potato',
      scheme: 'eu_standard',
      priorSixYearsAppliedKgCuHa: Number.NaN,
      currentYearAppliedKgCuHa: 0,
      plannedNextPassKgCuHa: 2,
      topsoilCopperMgPerKg: 25,
    }).passPermitted).toBe(false)

    // Silo CO2 blocks ambient aeration at 95% RH (EMC rewetting)
    expect(evaluateSiloCo2Aeration({
      siloId: 'SILO-01',
      grainMoisturePct: 14.5,
      grainTempC: 18,
      headspaceCo2Ppm: 500,
      ambientTempC: 10,
      ambientRelativeHumidityPct: 95,
    }).aerationFanAction).toBe('hold_condensation_risk')

    // Phytobac wash-pad blocks waterlogged 95% biomix
    expect(evaluateSprayerWashpadPhytobac({
      facilityName: 'Hof-Washpad-1',
      annualRinsateLiters: 4000,
      substrateVolumeM3: 15,
      substrateMoisturePct: 95,
      hasRainRoofCover: true,
      stormDrainIsolated: true,
      inFieldTripleRinsePerformed: true,
    }).whgCompliant).toBe(false)

    // Silage rejects wet Listeria risk & heated clamp
    expect(evaluateSilageFermentation({
      clampOrLotId: 'CLAMP-1',
      forageType: 'grass_silage',
      dryMatterPct: 28,
      ph: 5.4,
      butyricAcidGPerKgDm: 4.0,
      nh3NPercentOfTotalN: 12,
      lacticToAceticRatio: 1.5,
      yeastLog10CfuPerG: 6.0,
      clampFaceTempDeltaC: 20,
    }).feedOutSafe).toBe(false)

    // Liver fluke treats goats with lethal acute susceptibility like sheep
    const goatFluke = evaluateLiverFlukeForecast({
      pastureName: 'Flusswiese-1',
      species: 'goats',
      monthlyRainfallMm: 140,
      monthlyEvapotranspirationMm: 45,
      rainDaysPerMonth: 16,
      meanTempC: 15,
      standingWaterOrDitchMarginPresent: true,
    })
    expect(['high', 'acute_outbreak_risk']).toContain(goatFluke.flukeRiskLevel)

    // Thermal inversion blocks dead-calm isothermal drift
    expect(evaluateThermalInversionSpray({
      parcelName: 'Schlag-1',
      tempAt2mC: 12,
      tempAt10mC: 12,
      windSpeedMs: 0,
      relativeHumidityPct: 70,
      dropletSpectrum: 'coarse',
    }).sprayAllowed).toBe(false)

    // BienSchV B1-B4 fails closed on invalid class
    expect(evaluateBeeProtectionB1B4({
      parcelName: 'Raps-1',
      productBeeClass: 'NB6611' as any,
      cropFlowering: true,
      floweringWeedsPresent: false,
      aphidHoneydewPresent: false,
      applicationHourLocal24: 22,
      tankMixContainsPyrethroid: false,
      tankMixContainsAzoleFungicide: false,
    }).applicationPermitted).toBe(false)

    // Slurry storage accounts for rain under floating cover vs rigid rainproof roof
    const floating = evaluateSlurryStorageCapacity({
      holdingName: 'Hof-A',
      totalTankCapacityM3: 1000,
      hasRigidRainRoof: false,
      openLagoonSurfaceSqm: 400,
      monthlyRainfallMm: 80,
      monthlySlurryAndWashM3: 150,
      freeboardCm: 35,
      livestockDensityGvPerHa: 1.5,
      isLandlessHolding: false,
      tankWallHeightCm: 400,
    })
    const rigid = evaluateSlurryStorageCapacity({
      holdingName: 'Hof-A',
      totalTankCapacityM3: 1000,
      hasRigidRainRoof: true,
      openLagoonSurfaceSqm: 400,
      monthlyRainfallMm: 80,
      monthlySlurryAndWashM3: 150,
      freeboardCm: 35,
      livestockDensityGvPerHa: 1.5,
      isLandlessHolding: false,
      tankWallHeightCm: 400,
    })
    expect(floating.actualStorageMonths).toBeLessThan(rigid.actualStorageMonths)

    // Transition cow DCAD flags lethal dietary sulfur > 0.40% DM
    const dcad = evaluateTransitionCowDcad({
      groupName: 'Trockensteher-1',
      rationSodiumPctDm: 0.15,
      rationPotassiumPctDm: 1.2,
      rationChloridePctDm: 0.85,
      rationSulfurPctDm: 0.55,
      meanBloodBhbMmolL: 0.8,
      bodyConditionScore1To5: 3.4,
    })
    expect(dcad.sulfurToxicityAlert).toBe(true)
    // Too much sulfur is its own alert; with the DCAD on target, milk fever risk stays low.
    const sulfurOnTarget = evaluateTransitionCowDcad({
      groupName: 'Trockensteher-2', rationSodiumPctDm: 0.15, rationPotassiumPctDm: 1.2, rationChloridePctDm: 0.7,
      rationSulfurPctDm: 0.45, meanBloodBhbMmolL: 0.8, bodyConditionScore1To5: 3.4,
    })
    expect(sulfurOnTarget.dcadMeqPerKgDm).toBe(-105.8)
    expect(sulfurOnTarget.sulfurToxicityAlert).toBe(true)
    expect(sulfurOnTarget.milkFeverRisk).toBe('low')
    expect(sulfurOnTarget.recommendations.some(r => r.includes('well balanced'))).toBe(true)

    // Calf colostrum enforces TierSchNutztV >= 1.6 m^2 for 2-8 week calves
    expect(evaluateCalfColostrum({
      calfBirthWeightKg: 42,
      colostrumBrixPct: 24,
      hoursSinceBirthAtFirstFeed: 2,
      firstFeedVolumeLiters: 4,
      calfAgeWeeks: 4,
      housedIndividually: true,
      hutchOrPenAreaM2PerCalf: 1.5,
      starterGrainIntakeKgPerDay: 0.5,
    }).tierSchNutztVCompliant).toBe(false)

    // GAP ÖR 1a uses tiered rates (not flat 1300 EUR/ha)
    const gap = estimateGapEcoSchemeSubsidies({
      farmName: 'Tier Check',
      applicationYear: 2026,
      arableHectares: 100,
      nonProductiveStripHectares: 4,
      diverseCropRotationEligible: false,
      chemicalFreeArableHectares: 0,
    })
    expect(gap.totalEstimatedAnnualEur).toBe(2400)

    // CRCF biochar requires >= 200 yr durability
    const crcf = evaluateCrcfMrv({
      practiceType: 'biochar_permanent',
      grossRemovedTonnesCo2e: 50,
      baselineVerifiedByLabOrModel: true,
      additionalityProven: true,
      monitoringCommitmentYears: 10,
      coBenefitBiodiversityPositive: true,
      tillageReversalEventDetected: false,
    })
    expect(crcf.qualityCriteriaPassed).toBe(false)

    // GLÖZ 7 prevents infinite monoculture via catch crop
    expect(evaluateCropRotation({
      fieldName: 'Mono',
      previousCropsOldestFirst: ['maize', 'maize', 'maize'],
      proposedNextCrop: 'maize',
      catchCropGrownBetween: true,
    }).gaec7Compliant).toBe(false)

    // Gypsum-lime avoids Mg-rich dolomite on high-Mg / low Ca:Mg soils
    const lime = evaluateGypsumLime({
      subsoilPh: 5.2,
      exchangeableSodiumPct: 2,
      caToMgRatio: 2.1,
      cecMeqPer100g: 14,
      soilTexture: 'loam',
    })
    expect(lime.recommendedProduct).not.toContain('dolomit')

    // Soil sensor calibration handles 'silt' without throwing TypeError
    expect(() => evaluateSoilSensorCalibration({
      probeId: 'PROBE-1',
      dielectricPermittivity: 18,
      soilTempC: 14,
      bulkEcDsM: 0.5,
      texture: 'silt',
      consecutiveIdenticalReadings: 1,
    })).not.toThrow()
  })

  it('fixes Wave 6-17 medium edge cases (CTF, separator, DSCR, resistance, tank-mix B1, seeding, spectral, damage, soil-lab, slurry, apiary B1, viticulture, grain drying)', () => {
    expect(evaluateCtfTramline({
      baseModuleWidthM: 9,
      combineHeaderWidthM: 9,
      seedDrillWidthM: 0.2,
      sprayerBoomWidthM: 18,
      tireTrackWidthM: 0.6,
      arableHectares: 100,
    }).aligned).toBe(false)

    const sepLow = evaluateManureSeparator({
      rawSlurryM3: 100,
      rawDryMatterPct: 4,
      rawTotalNKgPerM3: 4,
      rawP2o5KgPerM3: 2,
      separatorType: 'screw_press',
      holdingPhosphorusSurplusKgP2o5: 500,
    })
    const sepHigh = evaluateManureSeparator({
      rawSlurryM3: 100,
      rawDryMatterPct: 12,
      rawTotalNKgPerM3: 4,
      rawP2o5KgPerM3: 2,
      separatorType: 'screw_press',
      holdingPhosphorusSurplusKgP2o5: 500,
    })
    expect(sepHigh.solidCakeTonnes).toBeGreaterThan(sepLow.solidCakeTonnes)

    const negDscr = evaluateFarmSuccessionDscr({
      annualEbitdaEur: -50_000,
      annualDebtPrincipalEur: 20_000,
      totalDebtBalanceEur: 250_000,
      currentInterestRatePct: 4,
      annualAltenteilAnnuityEur: 12_000,
      annualFamilyLivingDrawEur: 24_000,
    })
    expect(negDscr.stressedDscr).toBeLessThanOrEqual(negDscr.baselineDscr)

    expect(() => evaluateHerbicideResistanceRisk({
      parcelName: 'North',
      proposedHracGroup: '2',
      targetWeed: 'Alopecurus myosuroides',
      seasonYear: 2026,
      history: [null as any, { seasonYear: 2026, hracGroup: '2', productName: 'A', targetWeed: 'Alopecurus myosuroides' }],
    })).not.toThrow()

    const b1Mix = evaluateTankMixPlan({
      waterVolumeLHa: 200,
      waterPh: 7.0,
      waterHardnessDh: 10,
      requiredDriftReductionPct: 75,
      components: [
        { productName: 'Karate Zeon', formulation: 'EC_EW', chemicalFamily: 'pyrethroid', ratePerHa: 0.075, unit: 'L' },
        { productName: 'Folicur', formulation: 'EC_EW', chemicalFamily: 'triazole', ratePerHa: 1.0, unit: 'L' },
      ],
    })
    expect(b1Mix.compatible).toBe(false)
    expect(b1Mix.incompatibilityWarnings.some(w => /BienSchV|B1|synerg/i.test(w))).toBe(true)

    expect(() => computeVariableSeedingPlan({
      crop: 'Winter Wheat',
      fieldHectares: 20,
      targetPlantsPerM2: 320,
      thousandGrainWeightG: 46,
      germinationPercent: 95,
      purityPercent: 99,
      fieldEmergenceLossPercent: 10,
      bagSizeKg: 25,
      zoneMultipliers: [{} as any],
    })).toThrow(RangeError)

    const noSwir = evaluateSpectralZone({ zoneId: 'Z1', fieldName: 'North', areaHectares: 10, green: 0.08, red: 0.05, redEdge: 0.2, nir: 0.48 })
    expect(noSwir.ndwi).toBeNull()

    const partialDamage = buildAgriculturalDamageClaim({
      farmName: 'Test Farm',
      fieldName: 'South',
      crop: 'Wheat',
      cause: 'hail',
      discoveredAtIso: '2026-06-10T08:00:00Z',
      expectedYieldTonnesHa: 8,
      marketPriceEurPerTonne: 200,
      savedHarvestCostEurPerHa: 100,
      polygons: [{ label: 'P1', areaHectares: 10, severityPct: 30 }],
    })
    expect(partialDamage.savedHarvestCostEur).toBe(0)

    const siltLab = evaluateSoilLabReport({ soilTexture: 'silt', ph: 5.8, p2o5MgPer100g: 12, k2oMgPer100g: 15, mgMgPer100g: 8 })
    expect(siltLab.targetPh).toBe(6.4)

    const autumnSlurry = evaluateSlurrySpreadingGate({
      dateIso: '2026-08-20T10:00:00Z',
      landCover: 'growing_arable',
      applicationMethod: 'trailing_hose',
      nRateKgHa: 85,
    })
    expect(autumnSlurry.permitted).toBe(false)

    const b1Apiary = evaluateApiaryAndPollinators({
      apiaryName: 'Meadow Hives',
      hiveCount: 12,
      naturalMiteDropPerDay: 2,
      monthNumber: 5,
      nearbySprayScheduledWithin48h: true,
      sprayBeeClass: 'B1',
    })
    expect(b1Apiary.advisories.join(' ')).not.toMatch(/restrict to post-flight dusk window/i)
    expect(b1Apiary.advisories.join(' ')).toMatch(/banned|prohibited/i)

    const vit = evaluateViticultureStatus({
      vineyardName: 'Mosel',
      grapeVariety: 'Riesling',
      mustWeightOechsle: 82,
      titratableAcidityGL: 8,
      rainfall24hMm: 12,
      nightMinTempC: 10,
      leafWetnessHours: 10,
    })
    expect(vit.peronosporaRisk).toBe('high_infection_window')

    const dryNan = calculateGrainDrying({
      crop: 'wheat',
      wetTonnes: 100,
      initialMoisturePct: 18,
      ambientTempC: Number.NaN,
      ambientRhPct: Number.NaN,
    })
    expect(dryNan.ambientAerationSafe).toBeNull()
    expect(dryNan.ambientEquilibriumMoisturePct).toBeNull()
  })

  it('serializes concurrent idempotency keys, skips 401/429 caching, and supports SDK path/query/API-key options', async () => {
    let calls = 0
    const key = `idem-r3-${Date.now()}`
    const [r1, r2] = await Promise.all([
      runWithIdempotency({
        scope: 'test-r3',
        owner: { userId: 1 },
        key,
        payload: { a: 1 },
        execute: async () => {
          calls += 1
          await Bun.sleep(25)
          return Response.json({ ok: true, calls }, { status: 201, headers: { Location: '/items/1' } })
        },
      }),
      runWithIdempotency({
        scope: 'test-r3',
        owner: { userId: 1 },
        key,
        payload: { a: 1 },
        execute: async () => {
          calls += 1
          return Response.json({ ok: true, calls }, { status: 201 })
        },
      }),
    ])
    expect(calls).toBe(1)
    expect(r1.status).toBe(201)
    expect(r2.status).toBe(201)
    expect(r2.headers.get('location')).toBe('/items/1')

    // 401 responses must not poison the idempotency cache
    let authCalls = 0
    const authKey = `idem-auth-${Date.now()}`
    const first = await runWithIdempotency({
      scope: 'test-auth',
      owner: { userId: 1 },
      key: authKey,
      payload: { x: 1 },
      execute: async () => {
        authCalls += 1
        return Response.json({ ok: false }, { status: authCalls === 1 ? 401 : 200 })
      },
    })
    const second = await runWithIdempotency({
      scope: 'test-auth',
      owner: { userId: 1 },
      key: authKey,
      payload: { x: 1 },
      execute: async () => {
        authCalls += 1
        return Response.json({ ok: true }, { status: 200 })
      },
    })
    expect(first.status).toBe(401)
    expect(second.status).toBe(200)
    expect(authCalls).toBe(2)

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('authMode?: \'bearer\' | \'api-key\'')
    expect(sdk).toContain('X-API-Key')
    expect(sdk).toContain('resolveUrl(')
    const spec = buildOpenApi31Spec('https://openfarm.ing') as any
    expect(spec.components.securitySchemes.cookieAuth.name).toBe('auth-token')
  })

  it('ships /two-factor/setup view, split CSS bundles, and zero undefined {t:nav.features} tokens', () => {
    expect(existsSync(join(ROOT, 'resources/views/two-factor/setup.stx'))).toBe(true)
    expect(existsSync(join(ROOT, 'public/console.css'))).toBe(true)
    expect(existsSync(join(ROOT, 'public/playground.css'))).toBe(true)

    const featureDetail = readFileSync(join(ROOT, 'resources/views/features/[slug].stx'), 'utf8')
    expect(featureDetail).not.toContain('{t:nav.features}')
    expect(featureDetail).toContain('{t:nav.capabilities}')

    const layout = readFileSync(join(ROOT, 'resources/views/layouts/site.stx'), 'utf8')
    expect(layout).toContain('/console.css?v=')
    expect(layout).toContain('/playground.css?v=')

    // Ensure zero em-dashes or en-dashes in newly created setup view and translations
    const setupView = readFileSync(join(ROOT, 'resources/views/two-factor/setup.stx'), 'utf8')
    expect(setupView).not.toMatch(/[—–]/)
  })
})
