import type { SecurityOverview } from '../../app/Support/security/security-overview'
import { describe, expect, test } from 'bun:test'
import { PflSchGGateAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { EasaOperationCheckAction } from '../../app/Actions/Fleet/EasaComplianceActions'
import { KitzrettungConfirmAction } from '../../app/Actions/Security/KitzrettungRescueAction'
import { runComplianceAuditReport } from '../../app/Commands/ComplianceAudit'
import { evaluateHoldingComplianceWatchdog } from '../../app/Jobs/RunWave9ComplianceWatchdog'
import { composeSecurityAlertEmail } from '../../app/Mail/SecurityAlertEmail'
import { recordAiActDecision } from '../../app/Support/security/ai-act-ledger'
import { launchHold } from '../../app/Support/fleet/flight-blackbox'
import { buildFarmerGdprExport } from '../../app/Support/account-gdpr'
import { evaluateDriftWaterAndSeedDust } from '../../app/Support/agronomy/drift-water-matrix'
import { evaluateDuevRedZoneCompliance } from '../../app/Support/agronomy/duev-red-zone-compliance'
import { evaluateGaecCapConditionality } from '../../app/Support/agronomy/gaec-cap-conditionality'
import { evaluateIpmCompliance } from '../../app/Support/agronomy/ipm-compliance'
import { evaluateMrlResidueCompliance } from '../../app/Support/agronomy/mrl-residue-compliance'
import { evaluatePflSchGGate } from '../../app/Support/agronomy/pflschg-gate'
import { evaluateSubstanceBanAndNtMatrix } from '../../app/Support/agronomy/pflschanwv-substance'
import { evaluatePppAuthorisation } from '../../app/Support/agronomy/ppp-authorisation'
import { evaluatePppDisposalCompliance } from '../../app/Support/agronomy/ppp-disposal-and-empties'
import { evaluatePppStorageCompliance } from '../../app/Support/agronomy/ppp-storage'
import { validateAgronomicSafetyClamps } from '../../app/Support/agronomy/prescriptions'
import { evaluateSeedAndBiocontrolCompliance } from '../../app/Support/agronomy/seed-and-biocontrol-compliance'
import { buildSprayJournal, electronicRecordingLagDays, missingRecordContent } from '../../app/Support/agronomy/spray-compliance'
import { evaluateWsgProtectionZone } from '../../app/Support/agronomy/water-protection-wsg-check'
import { AssessmentRefusal } from '../../app/Support/assessment-refusal'
import { evaluateGermanAirspacePermits } from '../../app/Support/fleet/easa-airspace-permits'
import { evaluateBatteryChargingFireSafety } from '../../app/Support/fleet/easa-battery-charging-fire'
import { evaluateEasaCrossBorderCompliance } from '../../app/Support/fleet/easa-crossborder'
import { evaluateGeoCagingAndGrb } from '../../app/Support/fleet/easa-geo-caging-grb'
import { evaluateEasaLucAndOmCompliance } from '../../app/Support/fleet/easa-luc-om'
import { evaluateCampMaintenance } from '../../app/Support/fleet/easa-maintenance-camp'
import { buildEccairs2OccurrenceExport, hasOpenGroundingOccurrence, listEasaOccurrences, markEasaOccurrenceReported, recordEasaOccurrence, releaseOccurrenceGrounding, summarizeEasaOccurrences } from '../../app/Support/fleet/easa-occurrence'
import { evaluateEasaOperation } from '../../app/Support/fleet/easa-operations'
import { evaluateEasaPdraSts } from '../../app/Support/fleet/easa-pdra-sts'
import { evaluateWeatherIcingAndKp } from '../../app/Support/fleet/easa-weather-icing-notam'
import { groundedAircraft } from '../../app/Support/fleet/flight-blackbox'
import { evaluateAssetAirworthiness, MIN_EU_AVIATION_LIABILITY_EUR } from '../../app/Support/fleet/maintenance'
import { evaluatePilotCurrency } from '../../app/Support/fleet/pilot-currency'
import { evaluateRedAndBatteryCompliance } from '../../app/Support/fleet/red-battery-compliance'
import { computeEasaLuhnMod36CheckChar } from '../../app/Support/fleet/remote-id'
import { evaluateSoraOsoReadiness } from '../../app/Support/fleet/sora-oso'
import { evaluateUspaceConformance } from '../../app/Support/fleet/uspace-conformance'
import { evaluateBeekeepingCompliance } from '../../app/Support/herding/beekeeping-and-pollinator-law'
import { evaluateCattleWelfare } from '../../app/Support/herding/cattle-welfare'
import { evaluateEmergencySlaughterCompliance } from '../../app/Support/herding/emergency-slaughter'
import { evaluateBiosecurityAndAntimicrobial } from '../../app/Support/herding/herd-biosecurity-and-antimicrobial'
import { evaluateMutilationAndTraceability } from '../../app/Support/herding/livestock-mutilation-and-traceability'
import { evaluateLivestockTransportFitness } from '../../app/Support/herding/livestock-transport-fitness'
import { evaluatePastureOutdoorWelfare } from '../../app/Support/herding/pasture-and-outdoor-welfare'
import { evaluateSmallRuminantWelfareAudit } from '../../app/Support/herding/sheep-goat-shearing-and-predator'
import { evaluateSowFarrowingWelfare } from '../../app/Support/herding/sow-farrowing-welfare'
import { evaluateTierHaltKennzGAndBarnClimate } from '../../app/Support/herding/tierhaltkennzg-and-barn-climate'
import { evaluateTierSchGCompliance } from '../../app/Support/herding/tierschg-compliance'
import { evaluateAirspaceGate } from '../../app/Support/security/airspace'
import { recordFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'
import { evaluateHoldingComplianceScorecard } from '../../app/Support/security/compliance-scorecard'
import { planNonLethalResponse } from '../../app/Support/security/deterrence'
import { evaluateGdprAiActInterface } from '../../app/Support/security/gdpr-ai-act-interface'
import { evaluateGdprConsentAndArt22 } from '../../app/Support/security/gdpr-consent-art22'
import { evaluateEuDataActCompliance } from '../../app/Support/security/gdpr-eu-data-act'
import { buildBdsgSection4Signage, evaluateEmployeePrivacyCompliance, evaluateGdprDpoDuty, evaluateGdprLia, renderBdsgSection4SignageHtml } from '../../app/Support/security/gdpr-extended'
import {
  auditGdprProcessorTransfer,
  buildHoldingGdprRopa,
  evaluateGdprDpia,
  isSubjectProcessingRestricted,
  listGdprBreaches,
  listGdprDsars,
  markGdprBreachNotified,
  recordGdprBreach,
  recordGdprDsar,
  summarizeGdprBreaches,
  summarizeGdprDsars,
  updateGdprDsar,
} from '../../app/Support/security/gdpr-governance'
import { evaluateGdprMinimization } from '../../app/Support/security/gdpr-minimization'
import { evaluateNis2AndGdprIncident } from '../../app/Support/security/gdpr-nis2-incident'
import { evaluateRetentionAndLegalHold } from '../../app/Support/security/gdpr-retention-legal-hold'
import { evaluateGdprSubprocessorChain } from '../../app/Support/security/gdpr-subprocessor-chain'
import { evaluateTdddgAndPrivacyNotice } from '../../app/Support/security/gdpr-tdddg-cookies'
import { evaluateGdprTomsAndArt26 } from '../../app/Support/security/gdpr-toms-art26'
import { evaluateBdsgVideoCompliance } from '../../app/Support/security/privacy'
import { evaluateUspaceZones, parseEd269Zones } from '../../app/Support/security/uspace-ed269'
import { evaluateBirdDeterrenceCompliance } from '../../app/Support/wildlife/bird-deterrence-compliance'
import { confirmFawnReleased, confirmFawnRescued, createKitzrettungLink, evaluateKitzrettungCompliance } from '../../app/Support/wildlife/kitzrettung'
import { evaluateWildlifeMowingCorridor } from '../../app/Support/wildlife/wildlife-corridor-and-mowing'
import { callAction } from '../support/call-action'

/** The fields an evaluation is refused for, or null when it answers. */
const refusedFor = (evaluate: () => unknown): string[] | null => {
  try {
    evaluate()
    return null
  }
  catch (error) {
    if (error instanceof AssessmentRefusal)
      return error.missingFields
    throw error
  }
}

function validFullEasaOperatorId(country = 'DEU', base12 = '87awd3op2k1v', secret = 'xyz'): string {
  const check = computeEasaLuhnMod36CheckChar(`${base12}${secret}`)
  return `${country}${base12}${check}-${secret}`
}

describe('Strict EU Aviation Compliance (Reg. (EU) 2019/947, 2019/945, 2021/664, 376/2014, LuftVO §21h, LuftVG §37)', () => {
  const baseEasaOp = {
    mtomKg: 8.5,
    uasClassMark: 'C3' as const,
    operationMode: 'vlos' as const,
    plannedAltitudeAglM: 60,
    populationDensity: 'sparsely_populated' as const,
    airspaceClass: 'uncontrolled_rural_below_120m' as const,
    overUninvolvedPeople: false,
    overAssembliesOfPeople: false,
    horizontalDistanceToUninvolvedM: 200,
    distanceToResidentialAreaM: 300,
    dropsMaterialOrSprays: false,
    isNightFlight: false,
    greenAntiCollisionStrobeActive: true,
    directRemoteIdActive: true,
    geoAwarenessUpdated: true,
    operatorRegistrationId: 'DEU87awd3op2k1vq',
    pilotAgeYears: 32,
    pilotCertificate: 'A1_A3' as const,
    pilotCertificateExpiresAtIso: '2029-05-01T00:00:00Z',
    insuranceExpiresAtIso: '2028-01-01T00:00:00Z',
    liabilityCoverEur: 1_500_000,
    distanceToAirfieldM: 8000,
    distanceToFederalHighwayOrRailM: 900,
    distanceToHospitalOrEmergencyM: 4000,
    insideNatureReserve: false,
    overResidentialProperty: false,
    evaluatedAtIso: '2026-12-23T12:00:00Z',
  }

  test('clears compliant Open A3 agricultural scouting flight', () => {
    const verdict = evaluateEasaOperation(baseEasaOp)
    expect(verdict.compliant).toBe(true)
    expect(verdict.category).toBe('open_A3')
    expect(verdict.remoteIdMandatory).toBe(true)
    expect(verdict.verdictSha256).toHaveLength(64)
  })

  test('blocks assemblies of people, expired competency, under-age pilot, missing night strobe, low liability cover, and LuftVO §21h breaches', () => {
    const verdict = evaluateEasaOperation({
      ...baseEasaOp,
      overAssembliesOfPeople: true,
      isNightFlight: true,
      greenAntiCollisionStrobeActive: false,
      directRemoteIdActive: false,
      pilotAgeYears: 14,
      pilotCertificateExpiresAtIso: '2025-01-01T00:00:00Z',
      liabilityCoverEur: 500_000,
      distanceToHospitalOrEmergencyM: 40,
      insideNatureReserve: true,
      natureReserveExemptionGranted: false,
      overResidentialProperty: true,
      residentialPropertyOwnerConsent: false,
    })
    expect(verdict.compliant).toBe(false)
    expect(verdict.violations.some(v => v.includes('assemblies of people'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('green flashing light'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('Direct Remote ID'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('16 years'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('750,000 SDR'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('LuftVO §21h(3) Nr. 10'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('LuftVO §21h(3) Nr. 6'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('LuftVO §21h(3) Nr. 7'))).toBe(true)
  })

  test('classifies automated dock / BVLOS into Specific category with SORA 2.5 SAIL and requires valid authorisation & U-Space ID', () => {
    const blocked = evaluateEasaOperation({
      ...baseEasaOp,
      operationMode: 'automated_dock',
      airspaceClass: 'uspace_airspace',
      pilotCertificate: 'A1_A3',
    })
    expect(blocked.compliant).toBe(false)
    expect(blocked.category).toBe('specific')
    expect(blocked.soraEstimate?.independentFtsRequired).toBe(true)
    expect(blocked.violations.some(v => v.includes('USSP UAS Flight Authorisation'))).toBe(true)

    const cleared = evaluateEasaOperation({
      ...baseEasaOp,
      operationMode: 'automated_dock',
      airspaceClass: 'uspace_airspace',
      pilotCertificate: 'SPECIFIC_SORA',
      specificAuthorisationRef: 'LBA-DE-SORA-2026-441',
      specificAuthorisationExpiresAtIso: '2028-06-01T00:00:00Z',
      specificAuthorisationMaxAglM: 100,
      uspaceFlightAuthorisationId: 'USSP-AUTH-99182',
    })
    expect(cleared.compliant).toBe(true)
    expect(cleared.category).toBe('specific')
  })

  test('asks for the LuftVO §21h facts, the consents they call for and the authorised ceiling', async () => {
    const body = { ...baseEasaOp, evaluatedAtIso: undefined }
    for (const key of ['distanceToAirfieldM', 'distanceToFederalHighwayOrRailM', 'distanceToHospitalOrEmergencyM', 'insideNatureReserve', 'overResidentialProperty'])
      expect((await callAction(EasaOperationCheckAction, { ...body, [key]: undefined })).body.missingFields).toEqual([key])
    expect((await callAction(EasaOperationCheckAction, { ...body, insideNatureReserve: true })).body.missingFields).toEqual(['natureReserveExemptionGranted'])
    expect(refusedFor(() => evaluateEasaOperation({ ...baseEasaOp, overResidentialProperty: true }))).toEqual(['residentialPropertyOwnerConsent'])
    const authorised = { ...baseEasaOp, operationMode: 'bvlos' as const, specificAuthorisationRef: 'LBA-1', specificAuthorisationExpiresAtIso: '2028-06-01T00:00:00Z' }
    expect(refusedFor(() => evaluateEasaOperation(authorised))).toEqual(['specificAuthorisationMaxAglM'])
  })

  test('beside a railway the height stays below the distance, and the distance above 10 m', () => {
    const beside = (distanceToFederalHighwayOrRailM: number, plannedAltitudeAglM: number) =>
      evaluateEasaOperation({ ...baseEasaOp, distanceToFederalHighwayOrRailM, plannedAltitudeAglM }).compliant
    expect([beside(60, 59), beside(60, 60), beside(11, 5), beside(10, 5)]).toEqual([true, false, true, false])
  })

  test('radio, geo-caging and operations-manual checks ask for what decides them', () => {
    const radio = (dutyCyclePct?: number) => evaluateRedAndBatteryCompliance({
      radioLinks: [{ label: 'C2', band: 'eu_868_srd', eirpDbm: 14, dutyCyclePct, ceMarkedAndRedDocOnFile: true }],
      batteryEnergyWh: 90, un383TestSummaryOnFile: true, packSwollenOrDamaged: false, storageStateOfChargePct: 40, roadTransportPlanned: false, evaluatedAtIso: '2026-12-23T12:00:00Z',
    })
    expect(refusedFor(radio)).toEqual(['radioLinks[0].dutyCyclePct'])
    expect([radio(0.1).warnings.length, radio(1).warnings.length, radio(1).compliant, radio(1.1).compliant]).toEqual([0, 1, true, false])

    const caging = {
      aircraftType: 'multirotor' as const, cruiseSpeedMs: 10, flightHeightAglM: 60, reactionTimeSeconds: 2, gnssErrorMarginM: 1.04, declaredContingencyWidthM: 34, declaredGroundRiskBufferM: 90,
      ftsParachuteEquipped: true, windSpeedMs: 9, ftsTriggersInsideContingencyVolume: true, grbClearOfUninvolvedPersonsAndRoads: true,
    }
    expect(refusedFor(() => evaluateGeoCagingAndGrb(caging))).toEqual(['parachuteSinkRateMs'])
    // 20 + 12.5 + 1.04 = 33.54 m: 33.5 is too little although it rounds to the same.
    const width = (declaredContingencyWidthM: number) => evaluateGeoCagingAndGrb({ ...caging, parachuteSinkRateMs: 6, declaredContingencyWidthM })
    expect([width(33.5).compliant, width(33.54).compliant, width(33.5).minContingencyWidthM]).toEqual([false, true, 33.6])
    // 9 / 6 x 60 = 90 m of drift.
    expect([90, 89.96].map(declaredGroundRiskBufferM => evaluateGeoCagingAndGrb({ ...caging, parachuteSinkRateMs: 6, declaredGroundRiskBufferM }).compliant)).toEqual([true, false])

    const manual = {
      operatorName: 'Hof', holdsOrAppliesForLuc: false, accountableManagerNamed: true, safetyManagerNamedAndIndependent: true, operationsManualVersion: '3', operationsManualLastReviewedIso: '2026-06-01T00:00:00Z',
      erpCoversAllFiveEmergencyScenarios: true, lastErpDrillDateIso: '2026-06-01T00:00:00Z', siteSurveyCompletedForParcel: true, uninvolvedPersonBriefingDocumented: true, euDeclarationOfConformityOnFile: true,
      unapprovedAirframeModificationsPresent: false, technicalLogbookRetentionYears: 3, evaluatedAtIso: '2026-12-23T12:00:00Z',
    }
    expect(evaluateEasaLucAndOmCompliance({ ...manual, externalPilotAssigned: false }).compliant).toBe(true)
    expect(refusedFor(() => evaluateEasaLucAndOmCompliance({ ...manual, externalPilotAssigned: true }))).toEqual(['externalPilotOmAcknowledgementSigned'])
  })

  test('airspace preflight blocks leaked EASA private suffix, missing night green strobe, >120m AGL, and poor VLOS visibility', () => {
    const leaked = evaluateAirspaceGate({
      notamFeedAgeMinutes: 5,
      activeTemporaryRestrictionOverlap: false,
      remoteIdBroadcastVerified: true,
      operatorRegistrationId: validFullEasaOperatorId(),
      isNightFlight: true,
      greenAntiCollisionStrobeActive: false,
      plannedAltitudeAglM: 150,
      vlosRequired: true,
      visibilityM: 800,
    })
    expect(leaked.aerialPermitted).toBe(false)
    expect(leaked.reasons.some(r => r.includes('private suffix'))).toBe(true)
    expect(leaked.reasons.some(r => r.includes('green flashing anti-collision light'))).toBe(true)
    expect(leaked.reasons.some(r => r.includes('120 m AGL'))).toBe(true)
    expect(leaked.reasons.some(r => r.includes('1500 m horizontal visibility'))).toBe(true)
  })

  test('ED-269 parser enforces temporal applicability windows and refuses unreadable timestamps', () => {
    const zoneJson = [{
      identifier: 'ED-TFR-2026-1',
      name: 'Temporary Airshow TFR',
      restriction: 'PROHIBITED',
      applicability: { permanent: false, startDateTime: '2026-06-01T08:00:00Z', endDateTime: '2026-06-01T18:00:00Z' },
      zoneAuthority: [{ name: 'DFS Deutsche Flugsicherung' }],
      geometry: [{
        lowerLimit: 0,
        upperLimit: 300,
        uomDimensions: 'M',
        lowerVerticalReference: 'AGL',
        horizontalProjection: { type: 'Polygon', coordinates: [[[10.0, 50.0], [10.2, 50.0], [10.2, 50.2], [10.0, 50.2], [10.0, 50.0]]] },
      }],
    }]
    const zones = parseEd269Zones(zoneJson)
    expect(evaluateUspaceZones([[10.1, 50.1]], zones, '2026-06-01T12:00:00Z').status).toBe('PROHIBITED')
    expect(evaluateUspaceZones([[10.1, 50.1]], zones, '2026-06-02T12:00:00Z').status).toBe('CLEAR')
    expect(() => parseEd269Zones([{ ...zoneJson[0], applicability: { startDateTime: 'not-a-date' } }])).toThrow()
  })

  test('maintenance airworthiness enforces LuftVG §37 minimum cover and pilot competency expiry', () => {
    const verdict = evaluateAssetAirworthiness({
      serial: 'OF-EU-1',
      name: 'Scout',
      platform: 'drone_class_b',
      flightOrDriveHours: 10,
      hoursSinceLastInspection: 5,
      inspectionIntervalHours: 25,
      batteryCycles: 20,
      maxBatteryCycles: 250,
      operatorRegistrationId: 'DEU87awd3op2k1vq',
      insuranceExpiresAt: '2028-01-01T00:00:00Z',
      liabilityCoverEur: MIN_EU_AVIATION_LIABILITY_EUR - 1,
      pilotCompetencyExpiresAt: '2025-01-01T00:00:00Z',
    }, new Date('2026-12-23T00:00:00Z'))
    expect(verdict.dispatchPermitted).toBe(false)
    expect(verdict.blockingReasons.some(r => r.includes('750,000 SDR'))).toBe(true)
    expect(verdict.blockingReasons.some(r => r.includes('UAS.OPEN.070'))).toBe(true)
  })

  test('tracks Reg. (EU) 376/2014 72-hour mandatory aviation occurrences and overdue status', () => {
    const farmId = 980_001
    const occurred = new Date('2026-12-10T08:00:00Z')
    const rec = recordEasaOccurrence({
      farmId,
      assetSerial: 'SN-EU-42',
      kind: 'c2_or_fts_failure',
      occurredAtIso: occurred.toISOString(),
      summary: 'Lost primary WireGuard link and executed LoRaWAN FTS landing inside parcel.',
      recordedBy: 'pilot@example.de',
      now: new Date('2026-12-10T09:00:00Z'),
    })
    expect(rec.mandatory72hReport).toBe(true)
    expect(rec.groundingRequired).toBe(true)
    expect(rec.reportingDeadlineAt).toBe('2026-12-13T08:00:00.000Z')

    const overdueSummary = summarizeEasaOccurrences(farmId, new Date('2026-12-14T10:00:00Z'))
    expect(overdueSummary.overdue72hCount).toBeGreaterThanOrEqual(1)

    const reported = markEasaOccurrenceReported({
      farmId,
      occurrenceId: rec.occurrenceId,
      eccairsReference: 'ECCAIRS2-DE-2026-9910',
      correctiveAction: 'Replaced LTE antenna pigtail and verified failover.',
      actor: 'pilot@example.de',
      now: new Date('2026-12-11T10:00:00Z'),
    })
    expect(reported?.eccairsReference).toBe('ECCAIRS2-DE-2026-9910')
    expect(listEasaOccurrences(farmId, new Date('2026-12-14T10:00:00Z')).find(i => i.occurrenceId === rec.occurrenceId)?.overdue72h).toBe(false)
  })
})

describe('Strict Plant-Protection Compliance (PflSchG, PflSchAnwV, PflSchGerätV, Reg. 1107/2009, SUD, Reg. (EU) 2023/564)', () => {
  const baseSprayGate = {
    operatorSachkundeId: 'DE-SKN-BY-882910',
    lastFortbildungDateIso: '2025-02-15T00:00:00Z',
    sprayerInspectionExpiresAtIso: '2028-06-30T00:00:00Z',
    applicationPlatform: 'tractor_boom' as const,
    bvlRegistrationNo: '006543-00',
    productName: 'Fungicid Beispiel',
    productAuthorisationExpiresAtIso: '2029-12-31T00:00:00Z',
    requiredJkiDriftClassPct: 75 as const,
    installedJkiDriftClassPct: 90 as const,
    revokedImmediateBan: false,
    productCarriesNw800DrainageBan: false,
    productCarriesNgGroundwaterBan: false,
    requiredWaterwayBufferM: 10,
    actualWaterwayDistanceM: 15,
    slopeTowardWaterPercent: 1.5,
    operatorPpeVerified: true,
    ipmThresholdVerified: true,
    nonChemicalAlternativesEvaluated: true,
    sealedOrNonAgriculturalSurface: false,
    inPflSchAnwVProtectedArea: false,
    cropEppoCode: 'TRZAW',
    iacsParcelOrCoords: 'DEBYLI1234567890',
    bbchStage: 37,
    evaluatedAtIso: '2026-12-23T08:00:00Z',
  }

  test('clears fully compliant PflSchG pass and seals with SHA-256', () => {
    const verdict = evaluatePflSchGGate(baseSprayGate)
    expect(verdict.permitted).toBe(true)
    expect(verdict.status).toBe('cleared')
    expect(verdict.electronicRecordReady2026).toBe(true)
    expect(verdict.verdictSha256).toHaveLength(64)
  })

  test('blocks expired 3-year Fortbildung, expired Gerätekontrolle, revoked product, under-spec JKI nozzle, NW701 slope runoff, sealed surface, and <48h aerial notice', () => {
    const verdict = evaluatePflSchGGate({
      ...baseSprayGate,
      lastFortbildungDateIso: '2022-01-01T00:00:00Z',
      sprayerInspectionExpiresAtIso: '2026-01-01T00:00:00Z',
      revokedImmediateBan: true,
      installedJkiDriftClassPct: 50,
      slopeTowardWaterPercent: 4.5,
      vegetatedRunoffStripM: 5,
      parcelTileDrained: true,
      productCarriesNw800DrainageBan: true,
      operatorPpeVerified: false,
      ipmThresholdVerified: false,
      sealedOrNonAgriculturalSurface: true,
      inPflSchAnwVProtectedArea: true,
      applicationPlatform: 'aerial_drone',
      aerialExemptionRef: 'RP-ST-18-2026',
      aerialExemptionExpiresAtIso: '2027-06-01T00:00:00Z',
      aerialTerrain: 'other',
      aerialAdvanceNoticeHours: 24,
    })
    expect(verdict.permitted).toBe(false)
    expect(verdict.violations.some(v => v.includes('PflSchG §9(4)'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('Gerätekontrolle'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('immediate ban'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('JKI drift-reduction'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('NW701/NW706'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('NW800'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('PflSchG §12(2)'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('PflSchAnwV §4'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('48 hours'))).toBe(true)
  })

  test('prescriptions clamp enforces PflSchG §12(2) sealed surfaces, PflSchAnwV §4 protected areas, and §18 aerial conditions', () => {
    const verdict = validateAgronomicSafetyClamps({
      farmId: 1,
      fieldId: 2,
      productKind: 'plant_protection',
      productName: 'Test PPP',
      deliveryMode: 'aerial_drone',
      aerialSprayExemptionRef: 'EX-18-1',
      aerialSprayExemptionExpiresAt: '2025-01-01T00:00:00Z',
      aerialTerrainCategory: 'other',
      aerialAdvanceNoticeHours: 12,
      sealedOrNonAgriculturalSurface: true,
      inPflSchAnwVProtectedArea: true,
      zones: [{ zoneId: 'z1', ratePerHa: 1.5, unit: 'l_ha', waterwayDistanceM: 15 }],
    })
    expect(verdict.allowed).toBe(false)
    expect(verdict.violations.some(v => v.includes('sec. 12(2)'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('PflSchAnwV sec. 4'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('48 hours'))).toBe(true)
  })

  test('Reg. (EU) 2023/564 flags missing B2 start time and >30-day electronic recording lag', () => {
    const entry = {
      entryId: 'spr-1',
      appliedAt: '2026-05-10',
      recordedAt: '2026-06-25T10:00:00Z',
      fieldName: 'Nord',
      crop: 'Winter wheat',
      treatedHectares: 12,
      productName: 'B2 Produkt',
      bvlRegistrationNo: '006543-00',
      rateLPerHa: 1.0,
      beeClass: 'B2' as const,
      operatorName: 'M. Bauer',
      operatorCertificateId: 'SKN-1',
      typeOfUse: 'surface_treatment' as const,
      eppoCode: 'TRZAW',
      location: { kind: 'iacs_parcel' as const, value: 'DEBYLI123' },
      retainUntil: '2029-12-31',
    }
    expect(missingRecordContent(entry)).toContain('application_start_time')
    expect(electronicRecordingLagDays(entry)).toBeGreaterThan(30)
    const journal = buildSprayJournal('Hof Nord', [entry])
    expect(journal.lateElectronicEntries).toHaveLength(1)
  })
})

describe('Strict TierSchG, BNatSchG §44 & Kitzrettung Compliance', () => {
  test('wolf defaults to strict BNatSchG §44 observation-only standoff even when protectedRules is omitted', () => {
    const plan = planNonLethalResponse({ species: 'wolf', localHour: 23 })
    expect(plan.allowed).toBe(false)
    expect(plan.observationOnly).toBe(true)
    expect(plan.selectedCue).toBe('standoff_observation_only')
    expect(plan.maxSpeakerSplDb).toBe(0)
    expect(plan.spotlightAllowed).toBe(false)
  })

  test('TierSchG audit blocks electric prods, anaesthesia-free procedures, expired §11 permit, missing barn alarms, and >8-week individual calf pens', () => {
    const verdict = evaluateTierSchGCompliance({
      species: 'calves',
      keeperSachkundeVerified: false,
      dailyPhysicalInspectionDone: false,
      sickPenAndVetProtocolReady: true,
      waterAndFeedVerified: true,
      mechanicallyVentilatedBarn: true,
      ventilationAlarmTestedWithin30Days: false,
      emergencyBackupPowerReady: false,
      electricProdsOrShockDevicesUsed: true,
      automatedHerdingActive: true,
      humanAuthorisationAndAbortReady: false,
      commercialThirdPartyService: true,
      section11PermitRef: 'VET-11-OLD',
      section11PermitExpiresAtIso: '2025-01-01T00:00:00Z',
      painfulProcedurePlanned: true,
      anaesthesiaAndAnalgesiaProvided: false,
      permanentTetheringUsed: true,
      calfAgeWeeks: 10,
      calfIndividualPenUsed: true,
      calfLiveweightKg: 140,
      calfPenFloorAreaM2PerHead: 1.1,
      calfVisualAndTactileContact: false,
      calfRoughageAndIronFromDay8: false,
      evaluatedAtIso: '2026-12-23T10:00:00Z',
    })
    expect(verdict.compliant).toBe(false)
    expect(verdict.violations.some(v => v.includes('TierSchG §3 Nr. 11'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('TierSchG §5'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('TierSchG §11'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('TierSchNutztV §3(4)'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('TierSchNutztV §9(1)'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('TierSchNutztV §10(1)'))).toBe(true)
  })

  test('Kitzrettung due-diligence audit enforces 4h staleness, 95% coverage, Jagdpächter notice, and basket release tracking', () => {
    const stale = evaluateKitzrettungCompliance({
      fieldName: 'Wiese Ost',
      searchCompletedAtIso: '2026-05-20T05:30:00Z',
      mowStartsAtIso: '2026-05-20T11:00:00Z',
      hoursAfterLocalSunrise: 1.5,
      ambientTempC: 11,
      parcelCoveragePct: 88,
      hotspotsDetected: 3,
      hotspotsPhysicallyCleared: 2,
      huntingTenantNotified: false,
      mowingPatternInsideOut: false,
      scentFreeHandlingConfirmed: false,
      boxedFawnsCount: 2,
      releasedFawnsCount: 1,
      maxBasketDurationHours: 5.5,
    })
    expect(stale.mowingCleared).toBe(false)
    expect(stale.reSearchRequired).toBe(true)
    expect(stale.violations.some(v => v.includes('fresh thermal search'))).toBe(true)
    expect(stale.violations.some(v => v.includes('Jagdpächter'))).toBe(true)
    expect(stale.violations.some(v => v.includes('released after mowing'))).toBe(true)

    const link = createKitzrettungLink('https://openfarm.ing', {
      farmId: 980_002,
      fieldId: 7,
      fieldName: 'Wiese Ost',
      pins: [{ id: 'f1', label: 'Kitz 1', lat: 48.5, lon: 11.5 }],
    })
    const rescued = confirmFawnRescued(link.token, 'f1', 'Helfer A')
    expect(rescued.ok).toBe(true)
    const released = confirmFawnReleased(link.token, 'f1', 'Helfer A')
    expect(released.ok).toBe(true)
    if (released.ok)
      expect(released.session.pins[0]?.released).toBe(true)
  })
})

describe('Strict GDPR (Reg. (EU) 2016/679) & BDSG §4 Operational Governance', () => {
  test('Art. 15/20 farmer export includes mandatory Art. 15(1)(a)-(h) disclosures', () => {
    const exp = buildFarmerGdprExport(42, { profile: { email: 'farmer@example.de', password: 'secret' } })
    expect(exp.art15Disclosures.purposesOfProcessing.length).toBeGreaterThanOrEqual(4)
    expect(exp.art15Disclosures.dataSubjectRights.some(r => r.includes('Art. 18'))).toBe(true)
    expect(exp.art15Disclosures.retentionCriteria.plantProtection).toContain('PflSchG')
    expect((exp.categories.profile as Record<string, unknown>).password).toBeUndefined()
  })

  test('BDSG §4 video compliance checks retention cap, public-road masks, signage, and DPIA', () => {
    const bad = evaluateBdsgVideoCompliance({
      retentionHours: 240,
      adjacentPublicRoadOrFootpath: true,
      adjacentNeighbourDwellings: true,
      privacyMasks: [],
      entranceSignageVerified: false,
      signageListsControllerAndDpo: false,
      signageListsPurposeAndRetention: false,
      dpiaCompleted: false,
    })
    expect(bad.compliant).toBe(false)
    expect(bad.violations.some(v => v.includes('168 h'))).toBe(true)
    expect(bad.violations.some(v => v.includes('public roads'))).toBe(true)
    expect(bad.violations.some(v => v.includes('Art. 35(3)(c)'))).toBe(true)
  })

  test('Art. 33/34 breach register triages risk, enforces 72h deadline and late reason', () => {
    const farmId = 980_003
    const breach = recordGdprBreach({
      farmId,
      title: 'Unmasked perimeter clip exported to wrong email',
      discoveredAtIso: '2026-12-01T10:00:00Z',
      affectedDataCategories: ['aerial_or_cctv_imagery'],
      impacts: ['confidentiality'],
      estimatedAffectedSubjects: 4,
      dataEncryptedWithUncompromisedKey: false,
      containmentActions: 'Revoked link, requested deletion receipt, audited access logs.',
      recordedBy: 'owner@example.de',
      now: new Date('2026-12-01T11:00:00Z'),
    })
    expect(breach.triageOutcome).toBe('high_risk_notify_authority_and_subjects')
    expect(breach.authorityDeadlineAt).toBe('2026-12-04T10:00:00.000Z')
    expect(summarizeGdprBreaches(farmId, new Date('2026-12-05T12:00:00Z')).overdue72hCount).toBeGreaterThanOrEqual(1)

    // Late notification without reason must be refused under Art. 33(1)
    expect(() => markGdprBreachNotified({
      farmId,
      breachId: breach.breachId,
      authorityReference: 'LDA-BY-2026-77',
      actor: 'owner@example.de',
      now: new Date('2026-12-05T12:00:00Z'),
    })).toThrow(/lateNotificationReason/)

    const notified = markGdprBreachNotified({
      farmId,
      breachId: breach.breachId,
      authorityReference: 'LDA-BY-2026-77',
      lateNotificationReason: 'Forensic log correlation delayed over public holiday.',
      subjectsNotified: true,
      actor: 'owner@example.de',
      now: new Date('2026-12-05T12:00:00Z'),
    })
    expect(notified?.authorityReference).toBe('LDA-BY-2026-77')
    expect(listGdprBreaches(farmId, new Date('2026-12-05T12:00:00Z')).find(b => b.breachId === breach.breachId)?.overdue72h).toBe(false)
  })

  test('Art. 35/36 DPIA evaluator flags mandatory triggers and prior supervisory consultation on high residual risk', () => {
    const highRisk = evaluateGdprDpia({
      activityName: 'Night thermal perimeter drone',
      systematicMonitoringOfPublicOrPerimeter: true,
      aerialOpticalOrThermalCapture: true,
      automatedAiClassificationUsed: true,
      vulnerableSubjectsPossible: true,
      geofencePropertyClippingEnabled: false,
      hardwarePrivacyMasksVerified: false,
      exifMetadataStrippingEnabled: false,
      autoPurgeRetentionHours: 500,
      bdsgSection4SignagePosted: false,
      encryptionAtRestAndTransitVerified: true,
      dpoConsulted: false,
      humanOversightForAlertsVerified: false,
    })
    expect(highRisk.dpiaLegallyMandatory).toBe(true)
    expect(highRisk.residualRiskLevel).toBe('high')
    expect(highRisk.priorConsultationArt36Required).toBe(true)
  })

  test('Art. 30 RoPA builder & Art. 28 / Ch. V international transfer auditor', () => {
    const ropa = buildHoldingGdprRopa({
      farmId: 7,
      farmName: 'Gut Sonnenhof',
      controllerName: 'Gut Sonnenhof GmbH',
      dpoContactEmail: 'privacy@openfarm.ing',
      securityRetentionHours: 72,
      dpiaCompletedAt: '2026-10-01T00:00:00Z',
    })
    expect(ropa.activityCount).toBeGreaterThanOrEqual(5)
    expect(ropa.ropaSha256).toHaveLength(64)

    const badTransfer = auditGdprProcessorTransfer({
      processorName: 'US Cloud Analytics',
      processingCountryIso2: 'US',
      avvDpaSignedArt28: false,
      tomsVerifiedArt32: false,
      subprocessorListDisclosed: false,
      transferMechanism: 'eu_sccs_with_tia_art46',
      transferImpactAssessmentCompleted: false,
    })
    expect(badTransfer.compliant).toBe(false)
    expect(badTransfer.violations.some(v => v.includes('Schrems II'))).toBe(true)
  })

  test('Art. 12(3) / Art. 15-22 DSAR 1-month SLA & Art. 18 processing restriction tracker', () => {
    const farmId = 980_004
    const dsar = recordGdprDsar({
      farmId,
      subjectIdentifier: 'contractor@example.de',
      rightType: 'restriction_art18',
      receivedAtIso: '2026-11-01T09:00:00Z',
      identityVerified: true,
      recordedBy: 'owner@example.de',
      now: new Date('2026-11-01T10:00:00Z'),
    })
    expect(dsar.processingRestrictedArt18).toBe(true)
    expect(isSubjectProcessingRestricted(farmId, 'contractor@example.de')).toBe(true)
    expect(summarizeGdprDsars(farmId, new Date('2026-12-05T10:00:00Z')).overdueCount).toBeGreaterThanOrEqual(1)

    const resolved = updateGdprDsar({
      farmId,
      requestId: dsar.requestId,
      status: 'partially_fulfilled_statutory_override',
      processingRestrictedArt18: false,
      statutoryOverrideBasis: 'PflSchG §11 3-year spray journal retention',
      actor: 'owner@example.de',
      now: new Date('2026-11-15T10:00:00Z'),
    })
    expect(resolved?.status).toBe('partially_fulfilled_statutory_override')
    expect(listGdprDsars(farmId, new Date('2026-12-05T10:00:00Z')).find(d => d.requestId === dsar.requestId)?.overdue).toBe(false)
  })
})

describe('Extended Aviation, Plant-Protection, TierSchG & GDPR Governance Controls', () => {
  test('occurrence grounding holds autonomous dispatch until inspector releases with evidence', () => {
    const farmId = 980_010
    const rec = recordEasaOccurrence({
      farmId,
      assetSerial: 'SN-GROUND-1',
      kind: 'battery_thermal_runaway',
      occurredAtIso: '2026-12-20T09:00:00Z',
      summary: 'Cell #4 thermal runaway during dock charge; pack quarantined.',
      recordedBy: 'pilot@example.de',
      now: new Date('2026-12-20T09:15:00Z'),
    })
    expect(hasOpenGroundingOccurrence(farmId, 'SN-GROUND-1')).toBe(true)
    expect(() => releaseOccurrenceGrounding({ farmId, occurrenceId: rec.occurrenceId, inspector: 'chief@example.de', evidence: 'ok' })).toThrow()
    const released = releaseOccurrenceGrounding({
      farmId,
      occurrenceId: rec.occurrenceId,
      inspector: 'chief@example.de',
      evidence: 'Replaced BMS, charger contactor, and ran 3 thermal-monitored bench cycles.',
    })
    expect(released?.groundingReleasedBy).toBe('chief@example.de')
    expect(hasOpenGroundingOccurrence(farmId, 'SN-GROUND-1')).toBe(false)
  })

  test('SORA 2.5 OSO matrix catches SAIL IV robustness and enhanced-containment FTS gaps', () => {
    const verdict = evaluateSoraOsoReadiness({
      sail: 'IV',
      oso01OperatorCompetence: 'medium',
      oso02UasDesignAndManufacturing: 'low',
      oso03MaintenanceProgram: 'medium',
      oso05SystemSafetyReliability: 'medium',
      oso06C3LinkPerformance: 'medium',
      oso08OperationsManual: 'high',
      oso09RemoteCrewTraining: 'medium',
      oso10SafeRecoveryContainment: 'medium',
      oso16MultiCrewCoordination: 'medium',
      oso18FlightEnvelopeProtection: 'medium',
      oso23EnvironmentalConditions: 'medium',
      oso24AdverseWeatherQualification: 'medium',
      erpRobustness: 'medium',
      adjacentPopulatedOrControlledAirspace: true,
      independentFtsVerified: false,
      operationsManualVersion: 'OM-2.4',
    })
    expect(verdict.readyForAuthorisation).toBe(false)
    expect(verdict.enhancedContainmentRequired).toBe(true)
    expect(verdict.gaps.some(g => g.objective.includes('OSO #01'))).toBe(true)
    expect(verdict.gaps.some(g => g.objective.includes('Independent FTS'))).toBe(true)
  })

  test('pilot currency enforces zero-tolerance alcohol (LuftVO §4a), ArbZG duty/rest, and 90-day recency', () => {
    const blocked = evaluatePilotCurrency({
      pilotId: 'P-101',
      operationCategory: 'specific_sora',
      certificateExpiresAtIso: '2029-01-01T00:00:00Z',
      flightsLast90DaysOnType: 1,
      hoursLast90DaysOnType: 0.4,
      lastEmergencyDrillDateIso: '2024-01-01T00:00:00Z',
      bloodAlcoholPromille: 0.2,
      psychoactiveOrMedicalImpairment: false,
      dutyHoursLast24h: 11,
      restHoursSinceLastDuty: 8,
      evaluatedAtIso: '2026-12-23T10:00:00Z',
    })
    expect(blocked.clearedToFly).toBe(false)
    expect(blocked.refresherFlightRequired).toBe(true)
    expect(blocked.violations.some(v => v.includes('LuftVO §4a'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('ArbZG §3'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('ArbZG §5'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('90-day currency'))).toBe(true)
  })

  test('EU RED & ADR battery gate blocks US 915 MHz, excess 5.8 GHz power, damaged pack road transport, and post-2027 missing passport', () => {
    const verdict = evaluateRedAndBatteryCompliance({
      radioLinks: [
        { label: 'RC', band: 'us_915_fcc', eirpDbm: 20, ceMarkedAndRedDocOnFile: false },
        { label: 'VTX', band: 'eu_5800_srd', eirpDbm: 28, ceMarkedAndRedDocOnFile: true },
      ],
      batteryEnergyWh: 2400,
      un383TestSummaryOnFile: false,
      packSwollenOrDamaged: true,
      adrP911ContainmentUsed: false,
      storageStateOfChargePct: 90,
      roadTransportPlanned: true,
      adrClass9DocsAndPackagingReady: false,
      evaluatedAtIso: '2027-03-01T00:00:00Z',
    })
    expect(verdict.compliant).toBe(false)
    expect(verdict.violations.some(v => v.includes('915 MHz'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('EN 300 440'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('UN 38.3'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('P911'))).toBe(true)
    expect(verdict.violations.some(v => v.includes('Digital Battery Passport'))).toBe(true)
  })

  test('PPP chemical store gate enforces TRGS 510, WSG 100% bunding, EN 1717 air gap, and expired stock quarantine', () => {
    const bad = evaluatePppStorageCompliance({
      storeName: 'PSM Lager Nord',
      lockedSachkundeOnlyAccess: false,
      originalLabelledContainersOnly: false,
      separatedFromFoodAndFeed: true,
      totalLiquidVolumeLiters: 500,
      largestContainerLiters: 20,
      containmentBundCapacityLiters: 100,
      inWaterProtectionZone: true,
      floorDrainsSealedOrAbsent: false,
      storeTempC: 2,
      safetyDataSheetsAndInventoryCurrent: false,
      emergencySpillAndEyewashKitReady: false,
      expiredPastUseUpProductsInActiveStock: 2,
      fillStationEn1717AirGapVerified: false,
      emptyContainersTripleRinsedPamira: false,
    })
    expect(bad.compliant).toBe(false)
    expect(bad.requiredBundLiters).toBe(500)
    expect(bad.violations.some(v => v.includes('WSG 100%'))).toBe(true)
    expect(bad.violations.some(v => v.includes('Entsorgungspflicht'))).toBe(true)
    expect(bad.violations.some(v => v.includes('EN 1717'))).toBe(true)
  })

  test('PflSchAnwV active-substance ban, glyphosate §3b & BVL NT109 terrestrial drift matrix', () => {
    expect(evaluateSubstanceBanAndNtMatrix({
      activeSubstance: 'Chlorpyrifos',
      inWaterOrSpringProtectionArea: false,
      inCoreNatureProtectedArea: false,
      ntConditionCode: 'none',
      distanceToTerrestrialEdgeStructureM: 30,
      installedJkiDriftClassPct: 75,
    }).permitted).toBe(false)

    const gly = evaluateSubstanceBanAndNtMatrix({
      activeSubstance: 'Glyphosate',
      glyphosatePurpose: 'pre_harvest_desiccation',
      inWaterOrSpringProtectionArea: true,
      inCoreNatureProtectedArea: false,
      ntConditionCode: 'NT109',
      distanceToTerrestrialEdgeStructureM: 3,
      installedJkiDriftClassPct: 75,
    })
    expect(gly.permitted).toBe(false)
    expect(gly.violations.some(v => v.includes('Sikkation'))).toBe(true)
    expect(gly.violations.some(v => v.includes('5 m zero-spray'))).toBe(true)
    expect(gly.violations.some(v => v.includes('90% class'))).toBe(true)
  })

  test('TierSchG cattle housing, emergency slaughter / downer ban & BNatSchG §44 bird deterrence gates', () => {
    const cattle = evaluateCattleWelfare({
      cowCount: 100,
      usableCubicleCount: 85,
      calvingBoxCount: 1,
      calvingBoxMinAreaM2: 8,
      drinkingTroughCount: 3,
      electroTrainerKuhtrainerInstalled: true,
      onPasture: true,
      ambientTempC: 30,
      pastureShadeOrShelterAvailable: false,
      monthsSinceLastHoofTrimming: 8,
      lameCowsPercent: 14,
    })
    expect(cattle.compliant).toBe(false)
    expect(cattle.violations.some(v => v.includes('Kuhtrainer'))).toBe(true)
    expect(cattle.violations.some(v => v.includes('cubicle-to-cow'))).toBe(true)

    const downer = evaluateEmergencySlaughterCompliance({
      species: 'cattle',
      procedure: 'live_transport_attempt',
      animalNonAmbulatoryOrSeverelyInjured: true,
      operatorSlaughterSachkundeOrVetVerified: false,
      effectiveStunningVerified: false,
      backupStunnerImmediatelyAvailable: false,
      unconsciousnessVerifiedBeforeBleeding: false,
    })
    expect(downer.compliant).toBe(false)
    expect(downer.violations[0]).toContain('non-ambulatory')

    const bird = evaluateBirdDeterrenceCompliance({
      speciesGroup: 'raptor_or_owl',
      method: 'pyrotechnic_gas_cannon',
      monthNumber: 5,
      localHour24: 23,
      insideSpaOrWetland: true,
      activeNestingSitePresent: true,
      distanceToDwellingM: 200,
      standoffDistanceM: 15,
    })
    expect(bird.permitted).toBe(false)
    expect(bird.breedingSeasonWindowActive).toBe(true)
    expect(bird.violations.some(v => v.includes('BNatSchG §44'))).toBe(true)
  })

  test('GDPR Art. 6(1)(f) LIA, BDSG §38 DPO conflict check, BDSG §26 employee privacy & BDSG §4 signage', () => {
    const lia = evaluateGdprLia({
      processingActivity: 'Yard thermal camera',
      legitimateInterestStated: 'Prevent diesel and RTK dome theft at night.',
      lessIntrusiveAlternativeEvaluated: true,
      dataMinimisationApplied: true,
      withinReasonableExpectations: true,
      affectsVulnerableOrPublicPassersBy: true,
      hardwareMasksAndShortRetentionApplied: false,
      transparencySignagePostedArt13: false,
      rightToObjectMechanismArt21Ready: false,
    })
    expect(lia.legitimateInterestJustified).toBe(false)

    const dpo = evaluateGdprDpoDuty({
      staffAutomatedPersonalDataCount: 5,
      dpiaRequiredActivityActive: true,
      largeScaleSystematicMonitoringOrArt9: false,
      dpoDesignated: true,
      dpoIsOwnerManagingDirectorOrItHead: true,
      dpoContactPublishedArt37_7: false,
      dpoNotifiedToSupervisoryAuthority: false,
    })
    expect(dpo.dpoLegallyMandatory).toBe(true)
    expect(dpo.compliant).toBe(false)
    expect(dpo.violations.some(v => v.includes('Art. 38(6)'))).toBe(true)

    const emp = evaluateEmployeePrivacyCompliance({
      covertEmployeeMonitoringUsed: true,
      continuousLocationPerformanceProfiling: true,
      preShiftPrivacyNoticeProvided: false,
      mandatoryBiometricClockWithoutAlternative: true,
      worksCouncilPresent: true,
      worksCouncilAgreementBetrVG87Signed: false,
      workerLocationLogRetentionDays: 180,
    })
    expect(emp.compliant).toBe(false)
    expect(emp.violations.some(v => v.includes('BDSG §26'))).toBe(true)
    expect(emp.violations.some(v => v.includes('BetrVG §87'))).toBe(true)

    const sign = buildBdsgSection4Signage({
      farmId: 12,
      controllerName: 'Hof Muster',
      dpoContactEmail: 'privacy@openfarm.ing',
      retentionHours: 72,
      zoneDigestSha256: 'a'.repeat(64),
      privacyMaskCount: 2,
      dpiaCompletedAt: '2026-12-01T00:00:00Z',
      privacyPolicyUrl: 'https://openfarm.ing/de/privacy',
      locale: 'de',
    })
    expect(sign.headline).toContain('DSGVO')
    expect(sign.signageSha256).toHaveLength(64)
  })
})

describe('Operational Enforcement, U-Space Conformance, BVL NW Matrix, Sow Welfare, GDPR Minimization & Live Scorecard', () => {
  test('groundedAircraft unifies Reg. (EU) 376/2014 open occurrence holds with blackbox holds until inspector release', () => {
    const farmId = 980_020
    const rec = recordEasaOccurrence({
      farmId,
      assetSerial: 'SN-UNIFIED-HOLD-1',
      kind: 'flyaway_or_loss_of_containment',
      occurredAtIso: '2026-12-21T08:00:00Z',
      summary: 'Temporary GNSS multipath caused 20 m geofence overshoot; landed safely via manual override.',
      recordedBy: 'pilot@example.de',
      now: new Date('2026-12-21T08:10:00Z'),
    })
    expect(groundedAircraft(farmId)).toContain('SN-UNIFIED-HOLD-1')

    releaseOccurrenceGrounding({
      farmId,
      occurrenceId: rec.occurrenceId,
      inspector: 'chief@example.de',
      evidence: 'Replaced GNSS patch antenna, re-calibrated compass, passed two tethered hover tests.',
    })
    expect(groundedAircraft(farmId)).not.toContain('SN-UNIFIED-HOLD-1')
  })

  test('daily compliance watchdog escalates overdue EASA occurrences, GDPR breaches, Art. 34 notices, and overdue DSARs', () => {
    const farmId = 980_021
    recordEasaOccurrence({
      farmId,
      assetSerial: 'SN-WATCHDOG-1',
      kind: 'manned_aircraft_collision_or_airprox',
      occurredAtIso: '2026-12-10T10:00:00Z',
      summary: 'HEMS helicopter entered adjacent valley; drone descended immediately.',
      recordedBy: 'pilot@example.de',
      now: new Date('2026-12-10T10:15:00Z'),
    })
    recordGdprBreach({
      farmId,
      title: 'Lost unencrypted USB containing yard footage',
      discoveredAtIso: '2026-12-10T10:00:00Z',
      affectedDataCategories: ['aerial_or_cctv_imagery'],
      impacts: ['confidentiality'],
      estimatedAffectedSubjects: 12,
      dataEncryptedWithUncompromisedKey: false,
      containmentActions: 'Rotated credentials and started physical search.',
      recordedBy: 'owner@example.de',
      now: new Date('2026-12-10T10:30:00Z'),
    })
    recordGdprDsar({
      farmId,
      subjectIdentifier: 'neighbor@example.de',
      rightType: 'restriction_art18',
      receivedAtIso: '2026-10-01T09:00:00Z',
      identityVerified: true,
      recordedBy: 'owner@example.de',
      now: new Date('2026-10-01T09:15:00Z'),
    })

    const findings = evaluateHoldingComplianceWatchdog(farmId, Date.parse('2026-12-20T12:00:00Z'))
    expect(findings.some(f => f.category === 'easa_occurrence' && f.severity === 'critical')).toBe(true)
    expect(findings.some(f => f.category === 'easa_occurrence' && f.severity === 'warning')).toBe(true)
    expect(findings.some(f => f.category === 'gdpr_breach' && f.severity === 'critical')).toBe(true)
    expect(findings.some(f => f.category === 'gdpr_dsar' && f.severity === 'critical')).toBe(true)
    expect(findings.some(f => f.category === 'gdpr_dsar' && f.message.includes('Art. 18'))).toBe(true)
  })

  test('U-Space Reg. (EU) 2021/664 conformance gate triggers immediate DAR evacuation and detects 4D/NetRID/traffic breaches', () => {
    const dar = evaluateUspaceConformance({
      uspaceFlightAuthorisationId: 'USSP-DE-2026-881',
      horizontalDeviationM: 42,
      verticalDeviationM: 14,
      authorisedWindowStartIso: '2026-12-23T09:00:00Z',
      authorisedWindowEndIso: '2026-12-23T10:00:00Z',
      telemetryAtIso: '2026-12-23T10:05:00Z',
      networkIdHeartbeatAgeSeconds: 20,
      trafficServiceAgeSeconds: 45,
      dynamicAirspaceReconfigurationActive: true,
      estimatedEvacuationSeconds: 75,
    })
    expect(dar.conformanceState).toBe('dar_immediate_evacuate')
    expect(dar.flightMayContinue).toBe(false)
    expect(dar.immediateEvacuationRequired).toBe(true)
    expect(dar.violations.some(v => v.includes('Art. 4'))).toBe(true)
    expect(dar.violations.some(v => v.includes('Art. 8'))).toBe(true)
    expect(dar.violations.some(v => v.includes('Art. 10'))).toBe(true)
    expect(dar.violations.some(v => v.includes('Art. 11'))).toBe(true)

    const ok = evaluateUspaceConformance({
      uspaceFlightAuthorisationId: 'USSP-DE-2026-882',
      horizontalDeviationM: 4,
      verticalDeviationM: 2,
      authorisedWindowStartIso: '2026-12-23T09:00:00Z',
      authorisedWindowEndIso: '2026-12-23T10:00:00Z',
      telemetryAtIso: '2026-12-23T09:25:00Z',
      networkIdHeartbeatAgeSeconds: 2,
      trafficServiceAgeSeconds: 6,
      dynamicAirspaceReconfigurationActive: false,
    })
    expect(ok.conformanceState).toBe('conforming')
    expect(ok.flightMayContinue).toBe(true)
    expect(ok.verdictSha256).toHaveLength(64)
  })

  test('BVL NW605-642 waterway drift matrix, PflSchAnwV §4a bank floor, NW701 runoff & NH677-NH681 Heubach seed dust gate', () => {
    const blocked = evaluateDriftWaterAndSeedDust({
      nwConditionCode: 'NW607_1',
      installedJkiDriftClassPct: 50,
      labelBaseDistanceM: 20,
      labelDistanceAt75PctM: 15,
      labelDistanceAt90PctM: 10,
      actualWaterwayDistanceM: 8,
      permanentGreenStripAlongWater: false,
      slopeTowardWaterPercent: 3.5,
      vegetatedRunoffStripM: 10,
      sowingTreatedSeed: true,
      pneumaticPlanterDeflectorInstalled: false,
      seedHeubachDustGPer100kSeeds: 1.1,
      windSpeedAtSowingMs: 6.2,
    })
    expect(blocked.permitted).toBe(false)
    expect(blocked.statutoryBankFloorM).toBe(10)
    expect(blocked.violations.some(v => v.includes('NW607_1'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('NW701'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('NH677-NH681'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('Heubach'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('NH681'))).toBe(true)

    const ok = evaluateDriftWaterAndSeedDust({
      nwConditionCode: 'NW605_1',
      installedJkiDriftClassPct: 90,
      labelBaseDistanceM: 20,
      labelDistanceAt90PctM: 5,
      actualWaterwayDistanceM: 6,
      permanentGreenStripAlongWater: true,
      slopeTowardWaterPercent: 1.2,
      sowingTreatedSeed: true,
      pneumaticPlanterDeflectorInstalled: true,
      seedHeubachDustGPer100kSeeds: 0.4,
      windSpeedAtSowingMs: 3.1,
    })
    expect(ok.permitted).toBe(true)
    expect(ok.effectiveMinWaterwayDistanceM).toBe(5)
    expect(ok.verdictSha256).toHaveLength(64)
  })

  test('TierSchNutztV §30 & Dir. 2008/120/EC sow farrowing, mating group, weaning age & non-routine tail-docking gate', () => {
    const bad = evaluateSowFarrowingWelfare({
      farrowingPenAreaM2: 5.2,
      farrowingCrateConfinementDays: 14,
      matingCenterGroupAreaM2PerSow: 3.5,
      matingCenterIndividualCrateUsed: true,
      pigletWeaningAgeDays: 24,
      tailDockingPerformed: true,
      tailDockingNecessityDeclarationCurrent: false,
      tailBitingRiskFactorsRemediated: false,
      nestBuildingMaterialProvided: false,
    })
    expect(bad.compliant).toBe(false)
    expect(bad.violations.some(v => v.includes('6.5 m^2'))).toBe(true)
    expect(bad.violations.some(v => v.includes('5-day'))).toBe(true)
    expect(bad.violations.some(v => v.includes('Kastenstände'))).toBe(true)
    expect(bad.violations.some(v => v.includes('28-day'))).toBe(true)
    expect(bad.violations.some(v => v.includes('tail-docking'))).toBe(true)

    const good = evaluateSowFarrowingWelfare({
      farrowingPenAreaM2: 7.2,
      farrowingCrateConfinementDays: 4,
      matingCenterGroupAreaM2PerSow: 5.5,
      matingCenterIndividualCrateUsed: false,
      pigletWeaningAgeDays: 28,
      tailDockingPerformed: false,
      nestBuildingMaterialProvided: true,
    })
    expect(good.compliant).toBe(true)
    expect(good.certificateSha256).toHaveLength(64)
  })

  test('GDPR Art. 5 minimization, Art. 9 exclusion, optical bystander blurring & WP216 k-anonymity auditor', () => {
    const bad = evaluateGdprMinimization({
      datasetName: 'Crop Weed Training Dump',
      purpose: 'cooperative_benchmark',
      fieldNames: ['parcel_ndvi', 'driver_email', 'license_plate', 'yield_t_ha'],
      containsOpticalImagery: true,
      bystanderFaceAndPlateBlurringApplied: false,
      exifMetadataStripped: false,
      containsSpecialCategoryArt9: true,
      pseudonymizationKeySeparated: false,
      kAnonymityMinGroupSize: 2,
      retentionDays: 0,
    })
    expect(bad.compliant).toBe(false)
    expect(bad.anonymizationClass).toBe('identifiable_personal_data')
    expect(bad.flaggedPiiFields).toEqual(['driver_email', 'license_plate'])
    expect(bad.violations.some(v => v.includes('Art. 9(1)'))).toBe(true)
    expect(bad.violations.some(v => v.includes('k-anonymity'))).toBe(true)
    expect(bad.violations.some(v => v.includes('indefinite retention'))).toBe(true)

    const anon = evaluateGdprMinimization({
      datasetName: 'Regional NDVI Yield Benchmark',
      purpose: 'cooperative_benchmark',
      fieldNames: ['soil_zone_code', 'ndvi_mean', 'yield_t_ha'],
      containsOpticalImagery: true,
      bystanderFaceAndPlateBlurringApplied: true,
      exifMetadataStripped: true,
      containsSpecialCategoryArt9: false,
      pseudonymizationKeySeparated: true,
      kAnonymityMinGroupSize: 12,
      retentionDays: 365,
    })
    expect(anon.compliant).toBe(true)
    expect(anon.anonymizationClass).toBe('anonymized_wp216')
    expect(anon.auditSha256).toHaveLength(64)
  })

  test('live four-pillar holding compliance scorecard computes 0-100 scores, flags blocking items, and seals SHA-256 digest', () => {
    const baseOverview: SecurityOverview = {
      mode: 'night_armed',
      modes: [],
      zone: {
        id: 1,
        name: 'Hof Nord',
        humanStandoffM: 50,
        humanStandoffAglM: 35,
        retentionHours: 72,
        privacyMaskCount: 2,
        quietZoneCount: 1,
        zoneDigestSha256: 'a'.repeat(64),
        ruralWatchOptIn: false,
      },
      sensors: [],
      incidents: [],
      presences: [],
      permit: {
        id: 1,
        soraPermitRef: 'DE-LBA-SORA-2026-01',
        soraExpiresAt: '2028-01-01T00:00:00Z',
        soraValid: true,
        nightStrobeVerified: true,
        gdprSignageVerifiedAt: '2026-10-01T00:00:00Z',
        dpiaCompletedAt: '2026-10-01T00:00:00Z',
        controlRoomProvider: '',
        controlRoomConfigured: false,
        autoEscalateSeconds: 300,
        protectedSpeciesCount: 2,
      },
      metrics: {
        sensorsOnline: 2,
        sensorsTotal: 2,
        openIncidents: 0,
        legalHolds: 0,
        purgedCount: 0,
        complianceReady: true,
      },
    }

    const cleanCard = evaluateHoldingComplianceScorecard({
      farmId: 980_022,
      farmName: 'Clean Holding',
      overview: baseOverview,
      now: new Date('2026-12-23T12:00:00Z'),
    })
    expect(cleanCard.overallStatus).toBe('compliant')
    expect(cleanCard.overallScore).toBe(100)
    expect(cleanCard.blockingCount).toBe(0)
    expect(cleanCard.scorecardSha256).toHaveLength(64)
    // Nothing is recorded about sprays or animals, so neither is called compliant.
    expect(cleanCard.pillars.plantProtection).toMatchObject({ status: 'not_assessed', score: null })
    expect(cleanCard.pillars.tierSchGWelfare).toMatchObject({ status: 'not_assessed', score: null })

    // A new holding has no score at all. One that watches its yard owes a sign and an assessment.
    const blank: SecurityOverview = { ...baseOverview, permit: { ...baseOverview.permit, soraPermitRef: '', soraExpiresAt: '', soraValid: false, nightStrobeVerified: false, gdprSignageVerifiedAt: '', dpiaCompletedAt: '' } }
    const blankCard = evaluateHoldingComplianceScorecard({ farmId: 980_023, farmName: 'New holding', overview: blank })
    expect(blankCard).toMatchObject({ overallScore: null, overallStatus: 'not_assessed', warningCount: 0 })
    const watching = evaluateHoldingComplianceScorecard({ farmId: 980_023, farmName: 'New holding', overview: { ...blank, sensors: [{ kind: 'gate_contact' }] as unknown as SecurityOverview['sensors'] } })
    expect(watching.pillars.gdprBdsg.findings.map(finding => finding.code)).toEqual(['signage_missing', 'dpia_missing'])
    expect(watching.overallScore).toBe(80)

    // A waiting period that is running is the rule being kept.
    recordFieldSprayLockout({ farmId: 980_024, fieldId: 1, fieldName: 'North', productName: 'Fungicide', phiDays: 21, reiHours: 48, grazingBanDays: 21 })
    const waiting = evaluateHoldingComplianceScorecard({ farmId: 980_024, farmName: 'Sprayed', overview: blank })
    expect(waiting.pillars.plantProtection).toMatchObject({ status: 'compliant', score: 100, warnings: [] })
    expect(waiting.pillars.plantProtection.findings).toEqual([{ level: 'note', code: 'lockouts_active', count: 1, detail: '' }])

    const failingOverview: SecurityOverview = {
      ...baseOverview,
      zone: { ...baseOverview.zone, retentionHours: 240 },
      permit: { ...baseOverview.permit, soraValid: false },
    }
    const failingCard = evaluateHoldingComplianceScorecard({
      farmId: 980_021,
      farmName: 'Overdue Holding',
      overview: failingOverview,
      now: new Date('2026-12-20T12:00:00Z'),
    })
    expect(failingCard.overallStatus).toBe('non_compliant')
    expect(failingCard.pillars.euAviation.status).toBe('non_compliant')
    expect(failingCard.pillars.gdprBdsg.status).toBe('non_compliant')
    expect(failingCard.blockingCount).toBeGreaterThanOrEqual(4)
    expect(failingCard.overallScore).toBeLessThan(80)
  })
})

describe('Round 4 Deep Statutory Controls (LUC/OM, Cross-Border, IPM, PPP Authorisation, Mutilation/HIT, Transport Fitness, GDPR Art. 7/22/26/32)', () => {
  test('EASA Part C LUC SMS, Operations Manual annual review, ERP drill, EU DoC, and 3-year logbook gate', () => {
    const bad = evaluateEasaLucAndOmCompliance({
      operatorName: 'Agrarflug Nord GmbH',
      holdsOrAppliesForLuc: true,
      accountableManagerNamed: false,
      safetyManagerNamedAndIndependent: false,
      operationsManualVersion: 'OM-1.0',
      operationsManualLastReviewedIso: '2024-01-01T00:00:00Z',
      erpCoversAllFiveEmergencyScenarios: false,
      lastErpDrillDateIso: '2024-02-01T00:00:00Z',
      siteSurveyCompletedForParcel: false,
      uninvolvedPersonBriefingDocumented: false,
      euDeclarationOfConformityOnFile: false,
      unapprovedAirframeModificationsPresent: true,
      externalPilotAssigned: true,
      externalPilotOmAcknowledgementSigned: false,
      technicalLogbookRetentionYears: 1,
      evaluatedAtIso: '2026-12-23T00:00:00Z',
    })
    expect(bad.compliant).toBe(false)
    expect(bad.violations.some(v => v.includes('UAS.LUC.030'))).toBe(true)
    expect(bad.violations.some(v => v.includes('Operations Manual'))).toBe(true)
    expect(bad.violations.some(v => v.includes('Emergency Response Plan'))).toBe(true)
    expect(bad.violations.some(v => v.includes('UAS.LUC.070'))).toBe(true)
    expect(bad.violations.some(v => v.includes('3-year EASA minimum'))).toBe(true)

    const good = evaluateEasaLucAndOmCompliance({
      operatorName: 'Agrarflug Nord GmbH',
      holdsOrAppliesForLuc: true,
      accountableManagerNamed: true,
      safetyManagerNamedAndIndependent: true,
      operationsManualVersion: 'OM-3.2',
      operationsManualLastReviewedIso: '2026-09-01T00:00:00Z',
      erpCoversAllFiveEmergencyScenarios: true,
      lastErpDrillDateIso: '2026-10-15T00:00:00Z',
      siteSurveyCompletedForParcel: true,
      uninvolvedPersonBriefingDocumented: true,
      euDeclarationOfConformityOnFile: true,
      unapprovedAirframeModificationsPresent: false,
      externalPilotAssigned: true,
      externalPilotOmAcknowledgementSigned: true,
      technicalLogbookRetentionYears: 3,
      evaluatedAtIso: '2026-12-23T00:00:00Z',
    })
    expect(good.compliant).toBe(true)
    expect(good.auditSha256).toHaveLength(64)
  })

  test('EU cross-border Specific Art. 13, third-country Art. 41 & Reg. (EC) 785/2004 liability insurance gate', () => {
    const blocked = evaluateEasaCrossBorderCompliance({
      operatorRegistrationCountryIso2: 'GB',
      hostOperationCountryIso2: 'DE',
      operationCategory: 'specific_sora',
      hostNaaArt13ConfirmationReceived: false,
      localMitigationsUpdatedForHost: false,
      registeredInFirstEuMemberState: false,
      insuranceCoverEur: 500_000,
      insuranceTerritoriallyValidInHost: false,
      commercialAerialWorkCovered: false,
      insuranceCertificateCarriedOnSite: false,
    })
    expect(blocked.permitted).toBe(false)
    expect(blocked.isCrossBorder).toBe(true)
    expect(blocked.isThirdCountryOperator).toBe(true)
    expect(blocked.violations.some(v => v.includes('Art. 41'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('Art. 13(2)'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('900,000 EUR'))).toBe(true)

    const cleared = evaluateEasaCrossBorderCompliance({
      operatorRegistrationCountryIso2: 'NL',
      hostOperationCountryIso2: 'DE',
      operationCategory: 'specific_sora',
      hostNaaArt13ConfirmationReceived: true,
      localMitigationsUpdatedForHost: true,
      insuranceCoverEur: 1_500_000,
      insuranceTerritoriallyValidInHost: true,
      commercialAerialWorkCovered: true,
      insuranceCertificateCarriedOnSite: true,
    })
    expect(cleared.permitted).toBe(true)
    expect(cleared.verdictSha256).toHaveLength(64)
  })

  test('PflSchG §3 / Dir. 2009/128/EC Annex III 8-principle IPM, FRAC/IRAC/HRAC MoA rotation & EN 15695 Cat. 4 gate', () => {
    const bad = evaluateIpmCompliance({
      parcelName: 'Schlag Ost',
      targetPestOrWeed: 'Alopecurus myosuroides',
      preventiveCulturalMeasuresDocumented: false,
      fieldMonitoringCompleted: false,
      economicDamageThresholdExceeded: false,
      nonChemicalAlternativeEvaluated: false,
      doseMinimizedOrSpotTreated: false,
      plannedMoaGroup: 'HRAC-2',
      priorSeasonMoaGroups: ['HRAC-1', 'HRAC-2'],
      operatorPpeVerified: false,
      cabCat4FilterRequired: true,
      cabCat4FilterVerified: false,
      reentryNoticePostedForWorkers: false,
    })
    expect(bad.compliant).toBe(false)
    expect(bad.resistanceRotationRisk).toBe('high_consecutive_moa')
    expect(bad.violations.some(v => v.includes('Schadschwelle'))).toBe(true)
    expect(bad.violations.some(v => v.includes('HRAC-2'))).toBe(true)
    expect(bad.violations.some(v => v.includes('EN 15695'))).toBe(true)

    const ok = evaluateIpmCompliance({
      parcelName: 'Schlag Ost',
      targetPestOrWeed: 'Alopecurus myosuroides',
      preventiveCulturalMeasuresDocumented: true,
      fieldMonitoringCompleted: true,
      economicDamageThresholdExceeded: true,
      nonChemicalAlternativeEvaluated: true,
      doseMinimizedOrSpotTreated: true,
      plannedMoaGroup: 'HRAC-15',
      priorSeasonMoaGroups: ['HRAC-2'],
      operatorPpeVerified: true,
      cabCat4FilterRequired: true,
      cabCat4FilterVerified: true,
      reentryNoticePostedForWorkers: true,
    })
    expect(ok.compliant).toBe(true)
    expect(ok.resistanceRotationRisk).toBe('low')
  })

  test('PflSchG §12 Indikationszulassung, Art. 46 Aufbrauchfrist, Art. 53, GP-number & EU 2018/848 organic gate', () => {
    const bad = evaluatePppAuthorisation({
      productName: 'Sample Fungicide',
      bvlRegistrationNumber: '008123-00',
      isParallelImport: true,
      parallelImportGpNumber: 'INVALID',
      indicationMatchesCropAndPest: false,
      authorisationStatus: 'revoked_immediate_hazard',
      organicCertifiedParcel: true,
      listedInEuOrganicAnnexI: false,
      plannedApplicationDateIso: '2026-12-23T08:00:00Z',
    })
    expect(bad.permitted).toBe(false)
    expect(bad.violations.some(v => v.includes('GP-number'))).toBe(true)
    expect(bad.violations.some(v => v.includes('0-day use-up'))).toBe(true)
    expect(bad.violations.some(v => v.includes('Indikationszulassung'))).toBe(true)
    expect(bad.violations.some(v => v.includes('2018/848'))).toBe(true)

    const ok = evaluatePppAuthorisation({
      productName: 'Organic Copper',
      bvlRegistrationNumber: '024100-00',
      isParallelImport: false,
      indicationMatchesCropAndPest: true,
      authorisationStatus: 'active',
      organicCertifiedParcel: true,
      listedInEuOrganicAnnexI: true,
      plannedApplicationDateIso: '2026-12-23T08:00:00Z',
    })
    expect(ok.permitted).toBe(true)
    expect(ok.verdictSha256).toHaveLength(64)
  })

  test('TierSchG §§ 4c/5/6 mutilation & anaesthesia gate, TierSchNutztV §11 calf rules & ViehVerkV 7-day HIT traceability', () => {
    const chickBan = evaluateMutilationAndTraceability({
      species: 'poultry',
      procedure: 'male_chick_culling',
      anaesthesiaAndAnalgesiaVerified: false,
      licensedVetOrCertifiedOperator: true,
      livestockRegisterBestandsregisterCurrent: true,
    })
    expect(chickBan.compliant).toBe(false)
    expect(chickBan.violations.some(v => v.includes('TierSchG §4c'))).toBe(true)

    const calfBad = evaluateMutilationAndTraceability({
      species: 'cattle',
      procedure: 'calf_disbudding_or_dehorning',
      anaesthesiaAndAnalgesiaVerified: false,
      licensedVetOrCertifiedOperator: false,
      calvesKept: true,
      calfFreeWaterFromDay1: false,
      calfRoughageFromDay8: false,
      calfHemoglobinMmolPerL: 4.8,
      earTagsAppliedWithin7Days: false,
      hitDatabaseReportedWithin7Days: false,
      livestockRegisterBestandsregisterCurrent: false,
    })
    expect(calfBad.compliant).toBe(false)
    expect(calfBad.violations.some(v => v.includes('day 1'))).toBe(true)
    expect(calfBad.violations.some(v => v.includes('6.0 mmol/L'))).toBe(true)
    expect(calfBad.violations.some(v => v.includes('HIT-Datenbank'))).toBe(true)
  })

  test('an animal-welfare audit asks for the answers the species and the case call for', () => {
    const audit = {
      species: 'cattle' as const, keeperSachkundeVerified: true, dailyPhysicalInspectionDone: true, sickPenAndVetProtocolReady: true, waterAndFeedVerified: true, mechanicallyVentilatedBarn: false,
      electricProdsOrShockDevicesUsed: false, automatedHerdingActive: false, commercialThirdPartyService: false, painfulProcedurePlanned: false, permanentTetheringUsed: false, evaluatedAtIso: '2026-12-23T10:00:00Z',
    }
    expect(evaluateTierSchGCompliance(audit).compliant).toBe(true)
    const calves = { ...audit, species: 'calves' as const }
    expect(refusedFor(() => evaluateTierSchGCompliance(calves))).toEqual(['calfAgeWeeks', 'calfIndividualPenUsed', 'calfVisualAndTactileContact', 'calfRoughageAndIronFromDay8'])
    const group = { ...calves, calfAgeWeeks: 6, calfIndividualPenUsed: false, calfVisualAndTactileContact: true, calfRoughageAndIronFromDay8: true }
    expect(refusedFor(() => evaluateTierSchGCompliance(group))).toEqual(['calfLiveweightKg', 'calfPenFloorAreaM2PerHead'])
    expect([1.7, 1.69].map(calfPenFloorAreaM2PerHead => evaluateTierSchGCompliance({ ...group, calfLiveweightKg: 200, calfPenFloorAreaM2PerHead }).compliant)).toEqual([true, false])
    // Roughage from the eighth day of life, not from the third week.
    expect([0.9, 1].map(calfAgeWeeks => evaluateTierSchGCompliance({ ...group, calfAgeWeeks, calfIndividualPenUsed: true, calfRoughageAndIronFromDay8: false }).compliant)).toEqual([true, false])

    const herd = { species: 'cattle' as const, procedure: 'none' as const, anaesthesiaAndAnalgesiaVerified: true, licensedVetOrCertifiedOperator: true, livestockRegisterBestandsregisterCurrent: true }
    expect(refusedFor(() => evaluateMutilationAndTraceability(herd))).toEqual(['hitDatabaseReportedWithin7Days'])
    expect(refusedFor(() => evaluateMutilationAndTraceability({ ...herd, species: 'poultry' }))).toBeNull()
    const tagged = { ...herd, hitDatabaseReportedWithin7Days: true, earTagsAppliedWithin7Days: true }
    expect(refusedFor(() => evaluateMutilationAndTraceability(tagged))).toEqual(['calvesKept'])
    expect(evaluateMutilationAndTraceability({ ...tagged, calvesKept: false }).compliant).toBe(true)
    expect(refusedFor(() => evaluateMutilationAndTraceability({ ...tagged, calvesKept: true }))).toEqual(['calfFreeWaterFromDay1', 'calfRoughageFromDay8'])
    const fed = { ...tagged, calvesKept: true, calfFreeWaterFromDay1: true, calfRoughageFromDay8: true }
    expect([undefined, 6, 5.9].map(calfHemoglobinMmolPerL => evaluateMutilationAndTraceability({ ...fed, calfHemoglobinMmolPerL }).compliant)).toEqual([null, true, false])
  })

  test('fawns found and boxed are asked about, and the four hours are not rounded', () => {
    const search = {
      fieldName: 'W', searchCompletedAtIso: '2026-05-20T05:00:00Z', mowStartsAtIso: '2026-05-20T07:00:00Z', hoursAfterLocalSunrise: 1, ambientTempC: 9, parcelCoveragePct: 100, hotspotsDetected: 0,
      hotspotsPhysicallyCleared: 0, huntingTenantNotified: true, mowingPatternInsideOut: true, scentFreeHandlingConfirmed: true,
    }
    expect(evaluateKitzrettungCompliance(search).mowingCleared).toBe(true)
    const found = { ...search, hotspotsDetected: 2, hotspotsPhysicallyCleared: 2 }
    expect(refusedFor(() => evaluateKitzrettungCompliance(found))).toEqual(['boxedFawnsCount'])
    expect(evaluateKitzrettungCompliance({ ...found, boxedFawnsCount: 0 }).mowingCleared).toBe(true)
    expect(refusedFor(() => evaluateKitzrettungCompliance({ ...found, boxedFawnsCount: 1 }))).toEqual(['releasedFawnsCount', 'maxBasketDurationHours'])
    expect(['2026-05-20T09:00:00Z', '2026-05-20T09:00:10Z'].map(mowStartsAtIso => evaluateKitzrettungCompliance({ ...search, mowStartsAtIso }).mowingCleared)).toEqual([true, false])
  })

  test('the transport fitness gate answers like the floor-area gate', () => {
    const load = {
      species: 'calf' as const, plannedJourneyHours: 1, plannedDistanceKm: 40, isSlaughterTransport: false, isCrossBorderEuJourney: false, anyAnimalUnfitLateGestationOrInjured: false, ambientTempC: 18,
      vehicleActiveClimateControlVerified: true, transporterAuthorisationValid: true, driverCompetencyCertificateValid: true,
    }
    const cleared = (over: object) => evaluateLivestockTransportFitness({ ...load, youngestAnimalAgeDays: 60, ...over }).clearedToLoad
    expect(refusedFor(() => evaluateLivestockTransportFitness(load))).toEqual(['youngestAnimalAgeDays'])
    // Within Germany no calf under 28 days travels, however short the way, unless it is the farmer's own.
    expect([27, 28].map(youngestAnimalAgeDays => cleared({ youngestAnimalAgeDays }))).toEqual([false, true])
    expect(cleared({ youngestAnimalAgeDays: 20, ownAnimalsWithin50Km: true })).toBe(true)
    expect(cleared({ youngestAnimalAgeDays: 20, ownAnimalsWithin50Km: true, plannedDistanceKm: 60 })).toBe(false)
    expect([35, 36].map(ambientTempC => cleared({ ambientTempC }))).toEqual([true, false])
    expect([4.5, 5].map(plannedJourneyHours => cleared({ ambientTempC: 31, isSlaughterTransport: true, plannedJourneyHours }))).toEqual([true, false])
    const long = { species: 'cattle', plannedJourneyHours: 12, plannedDistanceKm: 700 }
    expect(refusedFor(() => cleared(long))).toEqual(['type2ApprovedVehicle', 'longJourneyAuthorisation', 'unweaned'])
    const approved = { ...long, type2ApprovedVehicle: true, longJourneyAuthorisation: true }
    expect([true, false].map(unweaned => cleared({ ...approved, unweaned }))).toEqual([false, true])
    expect(cleared({ ...approved, unweaned: false, type2ApprovedVehicle: false })).toBe(false)
    expect(refusedFor(() => cleared({ ...approved, species: 'swine', unweaned: false }))).toEqual(['continuousWater', 'averageLiveweightKg'])
    expect([12, 13].map(plannedJourneyHours => cleared({ species: 'poultry', plannedJourneyHours, youngestAnimalAgeDays: undefined }))).toEqual([true, false])
  })

  test('Reg. (EC) 1/2005 & German TierSchTrV §10 28-day calf age, 8-hour slaughter cap & thermal transport limits', () => {
    const blocked = evaluateLivestockTransportFitness({
      species: 'calf',
      plannedJourneyHours: 10,
      plannedDistanceKm: 120,
      isSlaughterTransport: true,
      isCrossBorderEuJourney: false,
      youngestAnimalAgeDays: 18,
      type2ApprovedVehicle: false,
      longJourneyAuthorisation: false,
      unweaned: true,
      anyAnimalUnfitLateGestationOrInjured: true,
      ambientTempC: 34,
      vehicleActiveClimateControlVerified: false,
      transporterAuthorisationValid: false,
      driverCompetencyCertificateValid: false,
    })
    expect(blocked.clearedToLoad).toBe(false)
    expect(blocked.violations.some(v => v.includes('TierSchTrV § 10(4)'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('TierSchTrV § 10(1)'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('30 C'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('Befähigungsnachweis'))).toBe(true)

    const ok = evaluateLivestockTransportFitness({
      species: 'calf',
      plannedJourneyHours: 3,
      plannedDistanceKm: 80,
      isSlaughterTransport: false,
      isCrossBorderEuJourney: false,
      youngestAnimalAgeDays: 35,
      anyAnimalUnfitLateGestationOrInjured: false,
      ambientTempC: 18,
      vehicleActiveClimateControlVerified: true,
      transporterAuthorisationValid: true,
      driverCompetencyCertificateValid: true,
    })
    expect(ok.clearedToLoad).toBe(true)
    expect(ok.verdictSha256).toHaveLength(64)
  })

  test('GDPR Art. 7/8 consent validity, Art. 22 automated decisions, Art. 32 TOMs & Art. 26 joint controllership auditors', () => {
    const consentBad = evaluateGdprConsentAndArt22({
      workflowName: 'Seasonal Worker Scoring & Newsletter',
      reliesOnConsent: true,
      consentGranularAndUnbundled: false,
      preTickedBoxesAbsent: false,
      withdrawalAsEasyAsOptIn: false,
      proofOfConsentVersionLogged: false,
      dataSubjectMinAgeYears: 14,
      automatedDecisionSignificantEffect: true,
      meaningfulHumanReviewBeforeEffect: false,
      art22ExceptionGround: 'none',
      rightToContestAndHumanInterventionReady: false,
      meaningfulLogicInformationDisclosedArt13: false,
    })
    expect(consentBad.compliant).toBe(false)
    expect(consentBad.violations.some(v => v.includes('Planet49'))).toBe(true)
    expect(consentBad.violations.some(v => v.includes('Art. 8(1)'))).toBe(true)
    expect(consentBad.violations.some(v => v.includes('Art. 22(1)'))).toBe(true)

    const tomsBad = evaluateGdprTomsAndArt26({
      systemOrArrangementName: 'Maschinenring Shared Portal',
      encryptionAtRestVerified: false,
      tls13InTransitVerified: true,
      mfaOrPasskeyOnPrivilegedAccounts: false,
      rbacLeastPrivilegeScoped: true,
      daysSinceLastBackupRestoreTest: 180,
      criticalPatchSlaDays: 30,
      daysSinceLastSecurityOrResilienceAudit: 400,
      isJointControllership: true,
      art26ArrangementSigned: false,
      art26EssenceMadeAvailableToSubjects: false,
      singleDsarContactPointDesignated: false,
    })
    expect(tomsBad.compliant).toBe(false)
    expect(tomsBad.violations.some(v => v.includes('Art. 32(1)(a)'))).toBe(true)
    expect(tomsBad.violations.some(v => v.includes('90-day'))).toBe(true)
    expect(tomsBad.violations.some(v => v.includes('Art. 26(1)'))).toBe(true)
    expect(tomsBad.violations.some(v => v.includes('Art. 26(2)'))).toBe(true)
  })
})

describe('Round 5 Statutory Controls (STS/PDRA, LuftVO CTR, MRL/RASFF, DueV Red Zone, TierHaltKennzG, TAMG/TAHAV, TDDDG, EU AI Act)', () => {
  test('EASA STS-01/STS-02 & PDRA-G01/G03 Specific-category scenario conformity gate', () => {
    const badSts2 = evaluateEasaPdraSts({
      scenario: 'STS_02',
      mtomKg: 28,
      characteristicDimensionM: 2.2,
      uasClassMark: 'C5',
      plannedAltitudeAglM: 140,
      operationMode: 'bvlos_without_observers',
      maxDistanceFromPilotM: 1500,
      controlledGroundAreaVerified: false,
      sparselyPopulatedAreaVerified: true,
      reservedOrSegregatedAirspace: false,
      uncontrolledAirspaceBelow150m: true,
      independentFtsAndGeocagingVerified: false,
      stsTheoreticalAndPracticalCertVerified: false,
    })
    expect(badSts2.eligible).toBe(false)
    expect(badSts2.requiredApprovalMechanism).toBe('operational_declaration')
    expect(badSts2.violations.some(v => v.includes('Class C6'))).toBe(true)
    expect(badSts2.violations.some(v => v.includes('1000 m'))).toBe(true)
    expect(badSts2.violations.some(v => v.includes('FTS'))).toBe(true)

    const okPdra = evaluateEasaPdraSts({
      scenario: 'PDRA_G01',
      mtomKg: 18,
      characteristicDimensionM: 2.1,
      uasClassMark: 'none_specific_custom',
      plannedAltitudeAglM: 120,
      operationMode: 'bvlos_without_observers',
      maxDistanceFromPilotM: 2500,
      controlledGroundAreaVerified: false,
      sparselyPopulatedAreaVerified: true,
      reservedOrSegregatedAirspace: false,
      uncontrolledAirspaceBelow150m: true,
      independentFtsAndGeocagingVerified: true,
      stsTheoreticalAndPracticalCertVerified: true,
      declarationOrPdraAuthorisationRef: 'DE-LBA-PDRA-G01-2026-44',
    })
    expect(okPdra.eligible).toBe(true)
    expect(okPdra.requiredApprovalMechanism).toBe('naa_pdra_authorisation')
    expect(okPdra.verdictSha256).toHaveLength(64)
  })

  test('German LuftVO §21 CTR 50 m general clearance, §21h(3) emergency scene / residential / 1:1 corridor & LuftVG §25 consent', () => {
    const blocked = evaluateGermanAirspacePermits({
      takeoffLandownerConsentVerified: false,
      insideControlledAirspaceCtr: true,
      plannedAltitudeAglM: 80,
      distanceToAirportFenceM: 1200,
      overResidentialProperty: true,
      residentialOwnerConsentVerified: false,
      mtomKg: 4.5,
      carriesOpticalOrAcousticSensor: true,
      isLocalDaytime06To22: true,
      activeEmergencyServiceSceneWithin100m: true,
      incidentCommanderClearance: false,
      within100mOfIndustrialSevesoOrPowerPlant: true,
      facilityOperatorConsentVerified: false,
      within100mOfFederalHighwayRailOrWaterway: true,
      lateralDistanceToTransportCorridorM: 20,
      transportAuthorityExemptionVerified: false,
    })
    expect(blocked.cleared).toBe(false)
    expect(blocked.violations.some(v => v.includes('LuftVG §25'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('DFS ATC'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('Nr. 11'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('Nr. 7'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('1:1 lateral'))).toBe(true)
  })

  test('EU Reg. (EC) 396/2005 MRL, 0.01 mg/kg baby-food cap & Reg. (EC) 178/2002 Art. 19 RASFF withdrawal gate', () => {
    const blocked = evaluateMrlResidueCompliance({
      lotCode: 'LOT-2026-W-04',
      cropName: 'Carrots',
      activeSubstance: 'Azoxystrobin',
      measuredResidueMgPerKg: 0.04,
      statutoryEuMrlMgPerKg: 1.0,
      substanceAuthorisedForCrop: true,
      infantOrBabyFoodContract: true,
      arfdUtilizationPct: 115,
      oneStepBackForwardTraceabilityVerified: false,
    })
    expect(blocked.marketReleasePermitted).toBe(false)
    expect(blocked.rasffNotificationArt19Required).toBe(true)
    expect(blocked.effectiveCeilingMgPerKg).toBe(0.01)
    expect(blocked.violations.some(v => v.includes('baby-food'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('RASFF'))).toBe(true)
  })

  test('German DueV §13a Nitrate Red-Zone -20% N cap, parcel 170 kg organic N limit & winter Sperrfrist gate', () => {
    const blocked = evaluateDuevRedZoneCompliance({
      parcelName: 'Feld West 12',
      inNitrateRedZoneSection13a: true,
      landUse: 'arable',
      fertiliserType: 'mineral_or_slurry',
      applicationDateIso: '2026-12-15T09:00:00Z',
      calculatedNDemandKgHa: 180,
      plannedTotalNKgHa: 165,
      parcelOrganicNKgHa: 185,
      soilFloodedWaterloggedSnowOrFrozen: true,
      slopeTowardWaterPercent: 11,
      waterwayDistanceM: 3,
      boundarySpreadingDeviceUsed: true,
      manureLabAnalysisOnFile: false,
      annualSoilNminSampleOnFile: false,
      isSpringCropFollowing: true,
      catchCropGrownBeforeSpringCrop: false,
    })
    expect(blocked.permitted).toBe(false)
    expect(blocked.effectiveNCapKgHa).toBe(144)
    expect(blocked.minWaterwayBufferM).toBe(5)
    expect(blocked.violations.some(v => v.includes('-20% Red-Zone'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('170 kg N/ha'))).toBe(true)
    expect(blocked.violations.some(v => v.includes('sec. 6(8)'))).toBe(true)
    expect(blocked.inBlockingPeriod).toBe(true)
    expect(blocked.violations.some(v => v.includes('Zwischenfrucht'))).toBe(true)
  })

  describe('DüV field check', () => {
    type Input = Parameters<typeof evaluateDuevRedZoneCompliance>[0]
    const spring: Input = {
      parcelName: 'Nord',
      inNitrateRedZoneSection13a: false,
      landUse: 'arable',
      fertiliserType: 'mineral_or_slurry',
      applicationDateIso: '2026-04-12T08:00:00Z',
      calculatedNDemandKgHa: 170,
      plannedTotalNKgHa: 130,
      parcelOrganicNKgHa: 80,
      soilFloodedWaterloggedSnowOrFrozen: false,
      slopeTowardWaterPercent: 1,
      waterwayDistanceM: 30,
      boundarySpreadingDeviceUsed: false,
      crop: 'other_winter_crop',
      lastMainCropHarvestDateIso: '2025-08-02',
      manureLabAnalysisOnFile: true,
      annualSoilNminSampleOnFile: true,
    }
    const check = (change: Partial<Input> = {}) => evaluateDuevRedZoneCompliance({ ...spring, ...change })
    const grass: Partial<Input> = { landUse: 'grassland', crop: undefined, lastMainCropHarvestDateIso: undefined, annualSoilNminSampleOnFile: undefined }

    test('permits what keeps every rule', () => {
      for (const change of [{}, { inNitrateRedZoneSection13a: true }, grass, { ...grass, inNitrateRedZoneSection13a: true }])
        expect([check(change).violations, check(change).permitted]).toEqual([[], true])
    })

    test('closes arable land from the harvest on, with the exceptions of the law', () => {
      const autumn = { applicationDateIso: '2026-09-05T08:00:00Z', lastMainCropHarvestDateIso: '2026-07-28' }
      expect(check(autumn)).toMatchObject({ permitted: false, inBlockingPeriod: true })
      expect(check({ ...autumn, lastMainCropHarvestDateIso: undefined })).toMatchObject({ permitted: false, inBlockingPeriod: null, missingFacts: ['lastMainCropHarvestDateIso'] })
      expect(check({ ...autumn, crop: undefined }).missingFacts).toEqual(['crop'])
      const rape: Partial<Input> = { ...autumn, crop: 'winter_rape', sowingDateIso: '2026-08-30', nRateKgHa: 55, ammoniumNRateKgHa: 28, autumnNitrogenNeedDocumented: true }
      expect(check(rape)).toMatchObject({ permitted: true, inBlockingPeriod: false })
      expect(check({ ...rape, nRateKgHa: 70 }).permitted).toBe(false)
      // Solid manure is not bound by the arable closure, only by its own period.
      expect(check({ ...autumn, fertiliserType: 'solid_manure_or_compost' }).permitted).toBe(true)
    })

    test('caps autumn nitrogen on grassland and closes red grassland from October', () => {
      const september = { ...grass, applicationDateIso: '2026-09-20T08:00:00Z' }
      expect(check(september).missingFacts).toEqual(['nRateKgHa'])
      expect([80, 81].map(nRateKgHa => check({ ...september, nRateKgHa }).permitted)).toEqual([true, false])
      expect([60, 61].map(nRateKgHa => check({ ...september, nRateKgHa, inNitrateRedZoneSection13a: true }).permitted)).toEqual([true, false])
      const october = { ...grass, nRateKgHa: 40, applicationDateIso: '2026-10-10T08:00:00Z' }
      expect([false, true].map(inNitrateRedZoneSection13a => check({ ...october, inNitrateRedZoneSection13a }).permitted)).toEqual([true, false])
    })

    test('bans solid manure for longer in a red area, by the calendar in Germany', () => {
      const solid = (applicationDateIso: string, red: boolean) => check({ ...grass, fertiliserType: 'solid_manure_or_compost', applicationDateIso, inNitrateRedZoneSection13a: red }).permitted
      expect([solid('2026-11-10T08:00:00Z', false), solid('2026-11-10T08:00:00Z', true)]).toEqual([true, false])
      expect([solid('2027-01-20T08:00:00Z', false), solid('2027-01-20T08:00:00Z', true)]).toEqual([true, false])
      // 23:30 UTC on 30 November is already 1 December in Germany.
      expect(solid('2026-11-30T23:30:00Z', false)).toBe(false)
    })

    test('never asks for less distance on a steeper slope', () => {
      const distances = [0, 4.9, 5, 10, 15].map(slopeTowardWaterPercent => check({ slopeTowardWaterPercent }).minWaterwayBufferM)
      expect(distances).toEqual([4, 4, 4, 5, 10])
      expect(check({ slopeTowardWaterPercent: 6, waterwayDistanceM: 3.5, slopeIncorporationOrCoverMet: true }).permitted).toBe(false)
    })

    test('asks about spring crops and the catch crop where a red area makes them decide', () => {
      const red = { inNitrateRedZoneSection13a: true, crop: undefined }
      expect(check(red).missingFacts).toContain('isSpringCropFollowing')
      expect(check({ ...red, crop: 'spring_sown_crop' }).missingFacts).toEqual(['catchCropGrownBeforeSpringCrop'])
      expect([true, false].map(catchCropGrownBeforeSpringCrop => check({ ...red, crop: 'spring_sown_crop', catchCropGrownBeforeSpringCrop }).permitted)).toEqual([true, false])
    })

    test('compares the nitrogen cap before rounding it', () => {
      const red = { inNitrateRedZoneSection13a: true, calculatedNDemandKgHa: 170.2 }
      expect([136.16, 136.17].map(plannedTotalNKgHa => check({ ...red, plannedTotalNKgHa }).permitted)).toEqual([true, false])
    })
  })

  test('TierHaltKennzG Levels 1-5, TierSchNutztV barn air/light & TAMG §58 / TAHAV §12c biosecurity antimicrobial gates', () => {
    const barnBad = evaluateTierHaltKennzGAndBarnClimate({
      barnName: 'Maststall 2',
      declaredTier: '4_auslauf_weide',
      extraSpacePercentAboveMinimum: 15,
      structuredRoughageAndFunctionalAreasProvided: true,
      outdoorClimateContactVerified: true,
      permanentOutdoorRunOrPastureVerified: false,
      euOrganicCertified: false,
      ammoniaPpm: 26,
      co2Ppm: 3500,
      h2sPpm: 6,
      daylightLux: 40,
      daylightHoursPerDay: 6,
      continuousNoiseDbA: 90,
      mechanicallyVentilated: true,
      backupGeneratorAndAlarmTestedWithin30Days: false,
    })
    expect(barnBad.compliant).toBe(false)
    expect(barnBad.verifiedTierEligible).toBe(false)
    expect(barnBad.violations.some(v => v.includes('Kennnummer'))).toBe(true)
    expect(barnBad.violations.some(v => v.includes('20 ppm'))).toBe(true)
    expect(barnBad.violations.some(v => v.includes('80 lux'))).toBe(true)

    const tamgBad = evaluateBiosecurityAndAntimicrobial({
      speciesGroup: 'fattening_pigs',
      holdingTherapyFrequency: 18.4,
      nationalKennzahl1Median: 6.2,
      nationalKennzahl2Quartile3: 12.0,
      veterinaryActionPlanSubmitted: false,
      humanReserveAntimicrobialUsed: true,
      hpCiaCephalosporinOrFluoroquinoloneUsed: true,
      tahavAntibiogramOnFile: false,
      routineProphylacticGroupUsePlanned: true,
      perimeterFenceAndHygieneLockVerified: false,
      newStockQuarantinePen21DaysVerified: false,
      renderingPickupOutsideCleanZone: false,
      pestControlLogCurrent: false,
    })
    expect(tamgBad.compliant).toBe(false)
    expect(tamgBad.tamgBenchmarkBand).toBe('above_kennzahl2_mandatory_action_plan')
    expect(tamgBad.violations.some(v => v.includes('Kennzahl 2'))).toBe(true)
    expect(tamgBad.violations.some(v => v.includes('2022/1255'))).toBe(true)
    expect(tamgBad.violations.some(v => v.includes('TÄHAV §12c'))).toBe(true)
  })

  test('TDDDG §25 cookie/Art. 13-14 notice auditor & EU AI Act Art. 5 prohibited / Annex I high-risk interface', () => {
    const cookieBad = evaluateTdddgAndPrivacyNotice({
      surfaceName: 'Public Marketing Portal',
      nonEssentialStorageOrThirdPartyLoadedBeforeConsent: true,
      onlyStrictlyNecessaryWithoutConsent: false,
      consentBannerShown: true,
      layer1EqualRejectButtonPresent: false,
      controllerIdentityAndDpoDisclosed: false,
      allPurposesAndArt6BasesDisclosed: true,
      recipientsAndChapterVTransfersDisclosed: true,
      retentionPeriodsDisclosed: true,
      allEightRightsAndArt77ComplaintDisclosed: false,
      indirectCollectionArt14Present: true,
      art14NoticeProvidedWithin30Days: false,
    })
    expect(cookieBad.compliant).toBe(false)
    expect(cookieBad.violations.some(v => v.includes('TDDDG §25(1)'))).toBe(true)
    expect(cookieBad.violations.some(v => v.includes('Reject All'))).toBe(true)
    expect(cookieBad.violations.some(v => v.includes('Art. 14(3)(a)'))).toBe(true)

    const aiBad = evaluateGdprAiActInterface({
      systemName: 'Autonomous Field Rover Vision',
      workplaceEmotionRecognitionUsed: true,
      untargetedFacialScrapingUsed: false,
      realTimePublicBiometricIdUsed: false,
      isSafetyComponentInMachineryOrUas: true,
      automaticEventLoggingAtLeast6Months: false,
      humanOversightAndPhysicalStopVerified: false,
      workersNotifiedPriorToDeploymentArt26_7: false,
      trainingDataBiasAndQualityAuditedArt10: false,
      userFacingAiOrSyntheticMedia: true,
      aiDisclosureLabelVisibleArt50: false,
    })
    expect(aiBad.compliant).toBe(false)
    expect(aiBad.riskTier).toBe('prohibited_art5')
    expect(aiBad.violations.some(v => v.includes('Art. 5(1)(f)'))).toBe(true)
    expect(aiBad.violations.some(v => v.includes('Art. 14'))).toBe(true)
    expect(aiBad.violations.some(v => v.includes('Art. 50'))).toBe(true)
  })
})

describe('Round 6 Statutory Controls (CAMP/LLP, Icing/Kp, PPP Disposal, GAEC/GLOEZ, Pasture, Wildlife Mowing, EU Data Act, NIS2)', () => {
  test('EASA CAMP Life-Limited Parts, AD/SB holds, dual-inspection sign-off & rotor-icing / geomagnetic Kp storm gates', () => {
    const campBad = evaluateCampMaintenance({
      assetSerial: 'OF-AG-42',
      lifeLimitedParts: [{ partName: 'Propeller Set A', currentHours: 220, maxHours: 200, currentCycles: 400, maxCycles: 500, monthsInstalled: 10, maxCalendarMonths: 24 }],
      overdueMandatoryAdOrSbCount: 1,
      flightCriticalMaintenancePerformed: true,
      independentDualInspectionSignedOff: false,
      functionalCheckFlightCompletedInSafeArea: false,
      daysSinceCorrosionAndChemicalInspection: 25,
      handlesCorrosiveAgPayloads: true,
    })
    expect(campBad.releasedToService).toBe(false)
    expect(campBad.expiredParts).toContain('Propeller Set A')
    expect(campBad.violations.some(v => v.includes('AD/SB'))).toBe(true)
    expect(campBad.violations.some(v => v.includes('dual-inspection'))).toBe(true)

    const wxBad = evaluateWeatherIcingAndKp({
      ambientTempC: 1.5,
      dewPointC: 0.5,
      visiblePrecipitationOrFreezingFog: true,
      certifiedDeIcingEquipped: false,
      measuredGustMs: 14,
      aircraftMaxDemonstratedWindMs: 10,
      densityAltitudeM: 1800,
      hoverThrustMarginPct: 14,
      geomagneticKpIndex: 7,
      precisionRtkOrBvlosMission: true,
      extendsPastCivilTwilight: true,
      nightAuthAndGreenStrobeVerified: false,
    })
    expect(wxBad.goForLaunch).toBe(false)
    expect(wxBad.icingRisk).toBe('severe_lockout')
    expect(wxBad.violations.some(v => v.includes('rotor-icing'))).toBe(true)
    expect(wxBad.violations.some(v => v.includes('Kp=7'))).toBe(true)
    expect(wxBad.violations.some(v => v.includes('SERA.5005'))).toBe(true)
  })

  test('KrWG AVV 02 01 08* PPP disposal / PAMIRA / WHG rinsate & EU CAP 2023-2027 GLOEZ 1-8 conditionality gates', () => {
    const dispBad = evaluatePppDisposalCompliance({
      bannedOrExpiredUnitsCount: 3,
      quarantinedSeparatelyFromActiveStock: false,
      certifiedHazardousWasteTransferReceiptOnFile: false,
      emptyContainersTripleOrPressureRinsed: false,
      emptyContainersDrainedDriedCapsRemoved: false,
      disposedViaPamiraOrLicensedCollector: false,
      burnedOrMunicipalWasteUsed: true,
      rinsateHandling: 'yard_drain_or_ditch_discharge',
    })
    expect(dispBad.compliant).toBe(false)
    expect(dispBad.violations.some(v => v.includes('AVV 02 01 08*'))).toBe(true)
    expect(dispBad.violations.some(v => v.includes('WHG §§ 32, 48'))).toBe(true)

    const gaecBad = evaluateGaecCapConditionality({
      parcelName: 'Moorwiese 4',
      permanentGrasslandPloughedWithoutPermit: true,
      peatlandOrWetlandDrainedOrDeepPloughed: true,
      waterwayBufferStripM: 1.5,
      erosionClass: 'KWasser2',
      winterPloughingPerformedDecToFeb: true,
      arableWinterSoilCoverPct: 60,
      consecutiveYearsSameMainCrop: 3,
      landscapeElementRemovedOrHedgeCutInBreedingBan: true,
    })
    expect(gaecBad.compliant).toBe(false)
    expect(gaecBad.breachedStandards).toEqual(['GAEC_1', 'GAEC_2', 'GAEC_4', 'GAEC_5', 'GAEC_6', 'GAEC_7', 'GAEC_8'])
  })

  test('TierSchG §2 outdoor pasture keeping (equine barbed-wire ban) & BNatSchG wildlife-safe mowing corridor gates', () => {
    const pastureBad = evaluatePastureOutdoorWelfare({
      species: 'equine',
      ambientTempC: -4,
      heavyRainOrWindChillActive: true,
      weatherShelterAndDryLyingAreaForAll: false,
      shadeAvailableInHeat: false,
      frostFreePotableWaterVerified: false,
      dailyPhysicalInspectionLogged: false,
      toxicPlantSweepCompleted: false,
      barbedWireUsedOnPerimeter: true,
      mudDepthAtFeedOrWaterCm: 25,
    })
    expect(pastureBad.compliant).toBe(false)
    expect(pastureBad.violations.some(v => v.includes('barbed-wire'))).toBe(true)
    expect(pastureBad.violations.some(v => v.includes('frost-free'))).toBe(true)

    const mowBad = evaluateWildlifeMowingCorridor({
      parcelName: 'Feuchtwiese Nord',
      mowingPattern: 'outside_in_spiral',
      cuttingHeightCm: 5,
      conditionerOrMulcherActive: true,
      isHighBiodiversityOrWetMeadow: true,
      isNightMowing: true,
      unmownRefugeStripPct: 0,
      inWildBoarOrAsfHuntingZone: true,
      huntingTenantNotifiedBeforeHarvest: false,
    })
    expect(mowBad.compliant).toBe(false)
    expect(mowBad.violations.some(v => v.includes('outside-in'))).toBe(true)
    expect(mowBad.violations.some(v => v.includes('night mowing'))).toBe(true)
    expect(mowBad.violations.some(v => v.includes('10 cm'))).toBe(true)
  })

  test('EU Data Act (2023/2854) machinery portability & EU NIS2 / BSIG 24h-72h-30d + GDPR Art. 33 incident gates', () => {
    const dataActBad = evaluateEuDataActCompliance({
      deviceOrServiceName: 'Connected Combine Telemetry',
      machineReadableAccessByDesign: false,
      freeUserAccessProvided: false,
      containsPersonalData: true,
      gdprArt6BasisVerifiedForMixedData: false,
      thirdPartyPortabilityEnabled: false,
      cloudSwitchingNoticeDays: 90,
      cloudSwitchingTransitionDays: 60,
      switchingExitFeeCharged: true,
      evaluatedAtIso: '2027-02-01T00:00:00Z',
    })
    expect(dataActBad.compliant).toBe(false)
    expect(dataActBad.violations.some(v => v.includes('Art. 3(1)'))).toBe(true)
    expect(dataActBad.violations.some(v => v.includes('Art. 4(12)'))).toBe(true)
    expect(dataActBad.violations.some(v => v.includes('Art. 29(1)'))).toBe(true)

    const nis2Bad = evaluateNis2AndGdprIncident({
      entityName: 'Regional Dairy Co-op GmbH',
      employeeCount: 85,
      annualTurnoverEur: 24_000_000,
      isFoodProductionOrSupplyChainEntity: true,
      significantIncidentActive: true,
      hoursSinceIncidentAwareness: 80,
      bsi24hEarlyWarningSubmitted: false,
      bsi72hIncidentAssessmentSubmitted: false,
      personalDataAlsoCompromised: true,
      gdprArt33SupervisoryNoticeSubmitted: false,
      mfaAndImmutableBackupsVerified: false,
      supplyChainVendorRiskAssessed: false,
    })
    expect(nis2Bad.nis2InScope).toBe(true)
    expect(nis2Bad.compliant).toBe(false)
    expect(nis2Bad.violations.some(v => v.includes('24-hour'))).toBe(true)
    expect(nis2Bad.violations.some(v => v.includes('72-hour formal'))).toBe(true)
    expect(nis2Bad.violations.some(v => v.includes('GDPR Art. 33(1)'))).toBe(true)
  })
})

describe('Round 7 Statutory Controls (VdS 3103 LiPo, SORA GRB, Plant Passport, WSG, BienSeuchV, Small Ruminant, Subprocessor Chain, Retention Conflict)', () => {
  test('VdS 3103 / DGUV 205-041 battery fire safety & EASA SORA 2.5 Contingency / Ground Risk Buffer geometry gates', () => {
    const batBad = evaluateBatteryChargingFireSafety({
      facilityName: 'Holzscheune Nord',
      totalStoredEnergyKwh: 120,
      en14470Type90OrF90CompartmentUsed: false,
      separationToCombustiblesM: 1,
      chargingAmbientTempC: -3,
      smokeAndThermalDetectorWired: false,
      liIonExtinguisherAndQuarantineDrumReady: false,
      unattendedOvernightChargingInBarn: true,
      damagedPacksQuarantinedOutdoors: false,
    })
    expect(batBad.compliant).toBe(false)
    expect(batBad.vdsEnergyTier).toBe('high_100kwh_plus')
    expect(batBad.violations.some(v => v.includes('F90'))).toBe(true)
    expect(batBad.violations.some(v => v.includes('lithium plating'))).toBe(true)

    const grbBad = evaluateGeoCagingAndGrb({
      aircraftType: 'multirotor',
      cruiseSpeedMs: 12,
      flightHeightAglM: 60,
      reactionTimeSeconds: 3,
      gnssErrorMarginM: 5,
      declaredContingencyWidthM: 20,
      declaredGroundRiskBufferM: 30,
      ftsParachuteEquipped: true,
      windSpeedMs: 8,
      parachuteSinkRateMs: 4,
      ftsTriggersInsideContingencyVolume: false,
      grbClearOfUninvolvedPersonsAndRoads: false,
    })
    expect(grbBad.compliant).toBe(false)
    expect(grbBad.minContingencyWidthM).toBeGreaterThan(50)
    expect(grbBad.minGroundRiskBufferM).toBe(120)
    expect(grbBad.violations.some(v => v.includes('Contingency Volume'))).toBe(true)
    expect(grbBad.violations.some(v => v.includes('Ground Risk Buffer'))).toBe(true)
  })

  test('EU 2016/2031 Plant Passport / SaatG / BNatSchG §40 biocontrol & German WHG WSG Zones I-III drinking-water gates', () => {
    const seedBad = evaluateSeedAndBiocontrolCompliance({
      lotOrBatchName: 'Potato Seed Lot 7',
      isRegulatedPlantMaterial: true,
      euPlantPassportVerifiedAndArchived3Yr: false,
      quarantinePestSuspected: true,
      pflanzenschutzdienstNotifiedAndQuarantined: false,
      isFarmSavedSeedNachbau: true,
      isProtectedHybridVariety: true,
      nachbauDeclarationFiled: false,
      releasesBiologicalControlAgent: true,
      agentIsIndigenousOrAuthorisedInGermany: false,
    })
    expect(seedBad.compliant).toBe(false)
    expect(seedBad.violations.some(v => v.includes('Plant Passport'))).toBe(true)
    expect(seedBad.violations.some(v => v.includes('quarantine pest'))).toBe(true)
    expect(seedBad.violations.some(v => v.includes('BNatSchG §40'))).toBe(true)

    const wsgBad = evaluateWsgProtectionZone({
      parcelName: 'Brunnenfeld 2',
      wsgZone: 'zone_II_inner',
      agriculturalActivityPlanned: true,
      slurryManureOrGrazingPlanned: true,
      pppHasGroundwaterOrWZoneRestriction: true,
      fieldEdgeManureOrSilageClampPlanned: true,
      autumnResidualNitrateKgHa: 62,
    })
    expect(wsgBad.permitted).toBe(false)
    expect(wsgBad.violations.some(v => v.includes('Zone II'))).toBe(true)
    expect(wsgBad.warnings.some(v => v.includes('45 kg/ha'))).toBe(true)
  })

  test('BienSeuchV apiary / AFB / Varroa law & TierSchG / TierSchHuV / ViehVerkV §34 sheep/goat wolf-fence audit', () => {
    const beeBad = evaluateBeekeepingCompliance({
      apiaryName: 'Bienenstand Heide',
      registeredWithVeterinaeramtAndTsk: false,
      migratoryRelocationPlanned: true,
      afbHealthCertificateMonthsOld: 14,
      insideActiveAfbRestrictedZone: true,
      annualVarroaTreatmentCompleted: false,
      onlyAuthorisedVarroaTreatmentsUsed: false,
      notifiableBeeDiseaseSuspected: true,
      veterinaeramtNotifiedImmediately: false,
    })
    expect(beeBad.compliant).toBe(false)
    expect(beeBad.violations.some(v => v.includes('BienSeuchV §1a'))).toBe(true)
    expect(beeBad.violations.some(v => v.includes('Sperrbezirk'))).toBe(true)
    expect(beeBad.violations.some(v => v.includes('Gesundheitszeugnis'))).toBe(true)

    const sheepBad = evaluateSmallRuminantWelfareAudit({
      flockName: 'Heidschnucken Herde 1',
      isWooledSheepBreed: true,
      monthsSinceLastShearing: 16,
      footrotLamenessPercent: 11,
      hoofTreatmentPlanActive: false,
      inWolfTerritory: true,
      electricFenceHeightCm: 75,
      electricFenceVoltageV: 2500,
      perimeterClosedWithNoGroundGapOver20cm: false,
      guardianDogsDeployed: true,
      guardianDogShelterWaterAndWarningSignsVerified: false,
      allAnimalsOver9MonthsDoubleTagged: false,
      annualHitJan1StichtagsmeldungFiled: false,
    })
    expect(sheepBad.compliant).toBe(false)
    expect(sheepBad.wolfCompensationEligible).toBe(false)
    expect(sheepBad.violations.some(v => v.includes('shorn'))).toBe(true)
    expect(sheepBad.violations.some(v => v.includes('Wolfsabweisender Grundschutz'))).toBe(true)
    expect(sheepBad.violations.some(v => v.includes('Stichtagsmeldung'))).toBe(true)
  })

  test('GDPR Art. 28 subprocessor chain & Art. 5/17 vs AO §147 / BDSG §4 retention & Legal-Hold proportionality auditors', () => {
    const subBad = evaluateGdprSubprocessorChain({
      primaryProcessorName: 'AgriTelemetry Cloud GmbH',
      writtenAuthorisationType: 'general_with_objection_right',
      changeNoticeWindowDays: 5,
      primaryProcessorRetainsFullLiabilityArt28_4: false,
      endOfContractDeletionOrReturnCommittedArt28_3g: false,
      subprocessors: [
        { name: 'US SMS Relay', tier: 2, countryIso2: 'US', flowDownAvvSignedArt28_4: false, chapterVSafeguardValidIfNonEea: false },
      ],
    })
    expect(subBad.compliant).toBe(false)
    expect(subBad.violations.some(v => v.includes('Art. 28(2)'))).toBe(true)
    expect(subBad.violations.some(v => v.includes('Art. 28(4)'))).toBe(true)
    expect(subBad.violations.some(v => v.includes('Art. 44'))).toBe(true)

    const retBad = evaluateRetentionAndLegalHold({
      recordClass: 'perimeter_cctv_clip',
      configuredRetentionDays: 30,
      legalHoldActive: true,
      underlyingProceedingClosed: true,
      erasureRequestReceived: true,
      restrictedToArchiveOnlyDuringOverride: false,
    })
    expect(retBad.compliant).toBe(false)
    expect(retBad.recommendedAction).toBe('purge_now')
    expect(retBad.violations.some(v => v.includes('case reference'))).toBe(true)
    expect(retBad.violations.some(v => v.includes('closed'))).toBe(true)
  })
})

describe('End-to-End Runtime Integration (ECCAIRS 2 Export, Printable BDSG Signage, Upkeep Emails & Kitzrettung Release Action)', () => {
  test('ECCAIRS 2 occurrence export emits E5X ADREP codes and SHA-256 digest', () => {
    const farmId = 980_030
    recordEasaOccurrence({
      farmId,
      assetSerial: 'OF-ECCAIRS-1',
      kind: 'battery_thermal_runaway',
      occurredAtIso: '2026-12-22T10:00:00Z',
      summary: 'Thermal runaway on bench pack during pre-flight test.',
      recordedBy: 'pilot@example.de',
      now: new Date('2026-12-22T10:15:00Z'),
    })
    const exported = buildEccairs2OccurrenceExport(farmId, new Date('2026-12-23T10:00:00Z'))
    expect(exported.schema).toBe('ECCAIRS2-E5X-UAS-JSON-v1')
    expect(exported.exportSha256).toHaveLength(64)
    expect(exported.reportingEntities[0]?.adrepEventType).toBe('F-NI-BATT')
    expect(exported.reportingEntities[0]?.occurrenceClass).toBe('SERIOUS_INCIDENT')
  })

  test('printable BDSG §4(2) HTML signage escapes controller text and renders print-ready A4 sheet in de/en/nl', () => {
    for (const locale of ['de', 'en', 'nl'] as const) {
      const sign = buildBdsgSection4Signage({
        farmId: 42,
        controllerName: 'Hof <Test> & Co',
        dpoContactEmail: 'privacy@openfarm.ing',
        retentionHours: 72,
        zoneDigestSha256: 'b'.repeat(64),
        privacyMaskCount: 3,
        dpiaCompletedAt: '2026-11-01T00:00:00Z',
        privacyPolicyUrl: 'https://openfarm.ing/privacy',
        locale,
      })
      const html = renderBdsgSection4SignageHtml(sign)
      expect(html).toContain('<!doctype html>')
      expect(html).toContain('Hof &lt;Test&gt; &amp; Co')
      expect(html).not.toContain('<Test>')
      expect(html).toContain(sign.signageSha256)
    }
  })

  test('watchdog attaches UpkeepNotice alerts for overdue EASA/GDPR/DSAR deadlines and renders localized emails cleanly', async () => {
    const findings = evaluateHoldingComplianceWatchdog(980_021, Date.parse('2026-12-20T12:00:00Z'))
    const notices = findings.flatMap(f => f.notice ? [f.notice] : [])
    expect(notices.some(n => n.item.code === 'easa_occurrence')).toBe(true)
    expect(notices.some(n => n.item.code === 'gdpr_breach')).toBe(true)
    expect(notices.some(n => n.item.code === 'gdpr_dsar')).toBe(true)

    for (const locale of ['en', 'de', 'nl'] as const) {
      const mail = await composeSecurityAlertEmail({
        facts: {
          kind: 'upkeep',
          occurredAt: '2026-12-20T12:00:00Z',
          items: notices.map(n => n.item),
        },
        farmName: 'Gut Lindenbach',
        recipient: 'owner',
        locale,
        consoleUrl: 'https://openfarm.ing/dashboard/security',
      })
      expect(mail.text).not.toMatch(/\{\w+\}/)
      expect(mail.text).not.toContain('\u2014')
      expect(mail.html).toContain('Gut Lindenbach')
    }
  })

  test('KitzrettungConfirmAction supports both rescue and post-mowing release via HTTP POST', async () => {
    const created = createKitzrettungLink('https://openfarm.ing', {
      farmId: 980_031,
      fieldId: 7,
      fieldName: 'Wiese Ost',
      mowStartsAt: '2026-05-15T08:00:00Z',
      pins: [{ id: 'fawn-9', label: 'Fawn #9', lat: 48.12, lon: 11.55, thermalDeltaC: 9.5, confidence: 0.94 }],
      ttlSeconds: 43_200,
    })

    const makeReq = (params: Record<string, string>) => ({
      headers: new Headers({ accept: 'application/json', host: 'openfarm.ing', origin: 'https://openfarm.ing' }),
      url: `https://openfarm.ing/api/wildlife/rescue/${created.token}/confirm`,
      getParam: (k: string) => k === 'token' ? created.token : '',
      get: (k: string) => params[k] ?? '',
    }) as any

    const rescueRes = await KitzrettungConfirmAction.handle(makeReq({ pin_id: 'fawn-9', volunteer: 'Max', action: 'rescue' })) as Response
    expect(rescueRes.status).toBe(200)
    const rescueJson = await rescueRes.json() as { ok: boolean, data: { pins: Array<{ rescued: boolean, released?: boolean }> } }
    expect(rescueJson.ok).toBe(true)
    expect(rescueJson.data.pins[0]?.rescued).toBe(true)

    const releaseRes = await KitzrettungConfirmAction.handle(makeReq({ pin_id: 'fawn-9', volunteer: 'Max', action: 'release' })) as Response
    expect(releaseRes.status).toBe(200)
    const releaseJson = await releaseRes.json() as { ok: boolean, data: { pins: Array<{ released?: boolean, releasedBy?: string }> } }
    expect(releaseJson.data.pins[0]?.released).toBe(true)
    expect(releaseJson.data.pins[0]?.releasedBy).toBe('Max')

    const dupRelease = await KitzrettungConfirmAction.handle(makeReq({ pin_id: 'fawn-9', volunteer: 'Max', action: 'release' })) as Response
    expect(dupRelease.status).toBe(409)
  })

  test('scorecard & watchdog surface pending EU AI Act review, open Kitzrettung holds, and stale DPIAs', () => {
    const farmId = 980_032
    recordAiActDecision({
      farmId,
      modelId: 'herd-drive-v2',
      modelVersion: '2.1.0',
      domain: 'autonomous_herding',
      riskTier: 'high_risk',
      inputFeatures: { thi: 71, windMs: 4.5 },
      confidence: 0.93,
      sensorAgeMinutes: 3,
      recommendation: 'Hold pasture gate transfer until dusk.',
    })
    const link = createKitzrettungLink('https://openfarm.ing', {
      farmId,
      fieldId: 9,
      fieldName: 'Nordwiese',
      pins: [
        { id: 'fawn-a', label: 'Fawn A', lat: 48.14, lon: 11.58, thermalDeltaC: 9.0, confidence: 0.92 },
        { id: 'fawn-b', label: 'Fawn B', lat: 48.141, lon: 11.581, thermalDeltaC: 8.8, confidence: 0.91 },
      ],
      ttlSeconds: 43_200,
    })
    confirmFawnRescued(link.token, 'fawn-a', 'Lena')

    const staleOverview = {
      mode: 'working_day',
      zone: { zoneDigestSha256: 'a'.repeat(64), retentionHours: 72, privacyMaskCount: 2, humanStandoffM: 30, humanStandoffAglM: 25 },
      metrics: { legalHolds: 0, purgedCount: 10 },
      sensors: [],
      permit: {
        soraPermitRef: 'DE-LBA-SORA-2026-99',
        soraValid: true,
        soraExpiresAt: '2027-06-01T00:00:00Z',
        nightStrobeVerified: true,
        gdprSignageVerifiedAt: '2026-01-01T00:00:00Z',
        dpiaCompletedAt: '2022-01-01T00:00:00Z',
      },
    } as unknown as SecurityOverview

    const scorecard = evaluateHoldingComplianceScorecard({
      farmId,
      farmName: 'Hof Nordwiese',
      overview: staleOverview,
      now: new Date('2026-12-24T12:00:00Z'),
    })
    expect(scorecard.pillars.gdprBdsg.warnings.some(w => w.includes('AI Act Art. 14'))).toBe(true)
    expect(scorecard.pillars.gdprBdsg.warnings.some(w => w.includes('Art. 35(11)'))).toBe(true)
    expect(scorecard.pillars.tierSchGWelfare.warnings.some(w => w.includes('awaiting rescue'))).toBe(true)
    expect(scorecard.pillars.tierSchGWelfare.warnings.some(w => w.includes('awaiting post-mowing release'))).toBe(true)

    const findings = evaluateHoldingComplianceWatchdog(farmId, Date.parse('2026-12-24T12:00:00Z'))
    expect(findings.some(f => f.category === 'ai_act_review')).toBe(true)
    expect(findings.some(f => f.category === 'kitzrettung')).toBe(true)
  })

  test('launchHold blocks grounded occurrence aircraft and clears after inspector release & ECCAIRS filing', () => {
    const farmId = 980_033
    const occ = recordEasaOccurrence({
      farmId,
      assetSerial: 'OF-GROUND-7',
      kind: 'c2_or_fts_failure',
      occurredAtIso: '2026-12-20T09:00:00Z',
      summary: 'C2 link dropped over north headland during test flight.',
      recordedBy: 'pilot@example.de',
      now: new Date('2026-12-20T09:10:00Z'),
    })
    expect(launchHold(farmId, 'OF-GROUND-7')?.status).toBe(409)
    expect(launchHold(farmId, '')?.status).toBe(422)
    expect(summarizeEasaOccurrences(farmId, new Date('2026-12-24T12:00:00Z')).overdue72hCount).toBe(1)

    markEasaOccurrenceReported({
      farmId,
      occurrenceId: occ.occurrenceId,
      eccairsReference: 'DE-LBA-2026-00991',
      actor: 'pilot@example.de',
      now: new Date('2026-12-24T12:05:00Z'),
    })
    expect(summarizeEasaOccurrences(farmId, new Date('2026-12-24T12:10:00Z')).overdue72hCount).toBe(0)

    releaseOccurrenceGrounding({
      farmId,
      occurrenceId: occ.occurrenceId,
      inspector: 'inspector@example.de',
      evidence: 'Replaced primary RF transceiver and verified dual-link failover on range test.',
      now: new Date('2026-12-24T12:15:00Z'),
    })
    expect(launchHold(farmId, 'OF-GROUND-7')).toBeNull()
  })

  test('runComplianceAuditReport produces structured multi-holding compliance audit report', async () => {
    const mockOverview = {
      mode: 'working_day',
      zone: { zoneDigestSha256: 'c'.repeat(64), retentionHours: 72, privacyMaskCount: 2, humanStandoffM: 30, humanStandoffAglM: 25 },
      metrics: { legalHolds: 0, purgedCount: 4 },
      sensors: [{ id: 1, kind: 'gate_contact' }],
      permit: {
        soraPermitRef: 'DE-LBA-SORA-2026-10',
        soraValid: true,
        soraExpiresAt: '2027-08-01T00:00:00Z',
        nightStrobeVerified: true,
        gdprSignageVerifiedAt: '2026-06-01T00:00:00Z',
        dpiaCompletedAt: '2026-06-01T00:00:00Z',
      },
    } as unknown as SecurityOverview

    const report = await runComplianceAuditReport({
      now: new Date('2026-12-24T12:00:00Z'),
      holdings: [{ id: 980_034, name: 'Hof Clean', userId: 1 }],
      loadOverview: async () => mockOverview,
    })
    expect(report.holdingsAudited).toBe(1)
    expect(report.nonCompliantCount).toBe(0)
    expect(report.brokenAuditChains).toBe(0)
    expect(report.entries[0]?.overallScore).toBe(100)
    expect(report.entries[0]?.auditChainValid).toBe(true)
    expect(report.entries[0]?.scorecardSha256).toHaveLength(64)
  })

  test('EU 2023/564 spray journal surfaces incomplete entries and >30-day electronic lag for console banners', () => {
    const journal = buildSprayJournal('Hof Test', [
      {
        entryId: 'sp-2026-1',
        appliedAt: '2026-04-01T06:00:00Z',
        recordedAt: '2026-05-15T10:00:00Z',
        fieldName: 'Nordfeld',
        crop: 'Winter Wheat',
        eppoCode: 'TRZAW',
        treatedHectares: 12,
        productName: 'Fungicide X',
        bvlRegistrationNo: '008123-00',
        rateLPerHa: 0.8,
        beeClass: 'B2',
        operatorName: 'Max',
        operatorCertificateId: 'SKN-1',
        windSpeedMs: 2.5,
        deltaTC: 5,
        waterwayBufferM: 10,
        retainUntil: '2029-12-31',
      },
    ])
    expect(journal.incomplete.length).toBe(1)
    expect(journal.lateElectronicEntries.length).toBe(1)
    expect(journal.lateElectronicEntries[0]?.lagDays).toBeGreaterThan(30)
  })
})

describe('a plant-protection or CAP answer without the fact that decides it', () => {
  const spray = {
    operatorSachkundeId: 'SK-1', lastFortbildungDateIso: '2026-02-10T00:00:00Z', sprayerInspectionExpiresAtIso: '2028-06-30T00:00:00Z', applicationPlatform: 'tractor_boom' as const,
    bvlRegistrationNo: '024120-00', productName: 'P', productAuthorisationExpiresAtIso: '2029-12-31T00:00:00Z', revokedImmediateBan: false, requiredJkiDriftClassPct: 50 as const,
    installedJkiDriftClassPct: 90 as const, requiredWaterwayBufferM: 10, actualWaterwayDistanceM: 25, slopeTowardWaterPercent: 1, productCarriesNw800DrainageBan: false,
    productCarriesNgGroundwaterBan: false, operatorPpeVerified: true, ipmThresholdVerified: true, nonChemicalAlternativesEvaluated: true, sealedOrNonAgriculturalSurface: false,
    inPflSchAnwVProtectedArea: false, cropEppoCode: 'TRZAW', iacsParcelOrCoords: 'DENILI0412340001', evaluatedAtIso: '2026-12-23T08:00:00Z',
  }

  test('the spray gate asks for the revocation, drainage and groundwater facts', async () => {
    const body = { ...spray, evaluatedAtIso: undefined }
    for (const key of ['revokedImmediateBan', 'productCarriesNw800DrainageBan', 'productCarriesNgGroundwaterBan'])
      expect([key, (await callAction(PflSchGGateAction, { ...body, [key]: undefined })).body.missingFields]).toEqual([key, [key]])
    expect(refusedFor(() => evaluatePflSchGGate({ ...spray, productCarriesNw800DrainageBan: true }))).toEqual(['parcelTileDrained'])
    expect(refusedFor(() => evaluatePflSchGGate({ ...spray, productCarriesNgGroundwaterBan: true }))).toEqual(['inGroundwaterSensitivityZone'])
    expect([false, true].map(parcelTileDrained => evaluatePflSchGGate({ ...spray, productCarriesNw800DrainageBan: true, parcelTileDrained }).permitted)).toEqual([true, false])
  })

  test('the use-up period ends 18 calendar months after the authorisation', () => {
    const expired = { ...spray, productAuthorisationExpiresAtIso: '2026-01-31T00:00:00Z' }
    expect(['2027-07-31T00:00:00Z', '2027-08-02T00:00:00Z'].map(useUpDeadlineIso => evaluatePflSchGGate({ ...expired, useUpDeadlineIso }).authorisationState))
      .toEqual(['grace_use_up_period', 'expired_or_revoked'])
  })

  test('a substance is only permitted under a name the BVL lists as approved', () => {
    const check = (activeSubstance: string, change = {}) => evaluateSubstanceBanAndNtMatrix({
      activeSubstance, inWaterOrSpringProtectionArea: false, inCoreNatureProtectedArea: false, ntConditionCode: 'none', distanceToTerrestrialEdgeStructureM: 30, installedJkiDriftClassPct: 90, ...change,
    })
    for (const name of ['Atrazin', 'atrazine', 'Chlorthalonil', 'S-Metolachlor', 'Diquat dibromide', 'Glufosinat-ammonium', 'Lindan', 'glyphosate-trimesium'])
      expect([name, check(name).permitted, check(name).substanceStatus]).toEqual([name, false, 'prohibited'])
    for (const name of ['banana', 'glyphosate + 2,4-D', 'Tebuconazoll'])
      expect([name, check(name).permitted, check(name).substanceStatus]).toEqual([name, false, 'unknown'])
    for (const name of ['tebuconazole', 'Tebuconazol', 'MCPA-Dimethylammonium', 'Clodinafop-propargyl', 'sulphur', '2,4-D'])
      expect([name, check(name).permitted]).toEqual([name, true])
    // A salt of glyphosate is glyphosate.
    expect(check('Glyphosat-Isopropylammonium').permitted).toBe(false)
    expect(check('Glyphosat-Isopropylammonium', { glyphosatePurpose: 'perennial_weed_spot_or_stubble' }).substanceStatus).toBe('restricted_conditions_met')
    expect(refusedFor(() => check('tebuconazole', { inCoreNatureProtectedArea: true }))).toEqual(['herbicideOrBeeHazardousInsecticide'])
    expect(check('MCPA', { inCoreNatureProtectedArea: true, herbicideOrBeeHazardousInsecticide: true }).permitted).toBe(false)
  })

  test('sowing treated seed needs the dust, the wind and the deflector', () => {
    const sowing = {
      nwConditionCode: 'NW605_1' as const, installedJkiDriftClassPct: 90 as const, labelBaseDistanceM: 5, actualWaterwayDistanceM: 20, permanentGreenStripAlongWater: true, slopeTowardWaterPercent: 1,
      sowingTreatedSeed: true, pneumaticPlanterDeflectorInstalled: true, seedHeubachDustGPer100kSeeds: 0.4, windSpeedAtSowingMs: 3,
    }
    expect(evaluateDriftWaterAndSeedDust(sowing).permitted).toBe(true)
    for (const key of ['pneumaticPlanterDeflectorInstalled', 'seedHeubachDustGPer100kSeeds', 'windSpeedAtSowingMs'])
      expect(refusedFor(() => evaluateDriftWaterAndSeedDust({ ...sowing, [key]: undefined }))).toEqual([key])
  })

  test('rinsate, erosion class and farm-saved seed ask for what they turn on', () => {
    const disposal = {
      bannedOrExpiredUnitsCount: 0, quarantinedSeparatelyFromActiveStock: true, emptyContainersTripleOrPressureRinsed: true, emptyContainersDrainedDriedCapsRemoved: true,
      disposedViaPamiraOrLicensedCollector: true, burnedOrMunicipalWasteUsed: false, rinsateHandling: 'in_field_1_to_10_dilution_on_treated_crop' as const,
    }
    expect(refusedFor(() => evaluatePppDisposalCompliance(disposal))).toEqual(['inFieldRinsateExceedsLabelMaxRate'])
    expect([false, true].map(inFieldRinsateExceedsLabelMaxRate => evaluatePppDisposalCompliance({ ...disposal, inFieldRinsateExceedsLabelMaxRate }).compliant)).toEqual([true, false])
    const gaec = {
      parcelName: 'N', permanentGrasslandPloughedWithoutPermit: false, peatlandOrWetlandDrainedOrDeepPloughed: false, waterwayBufferStripM: 5, erosionClass: 'KWasser2' as const,
      arableWinterSoilCoverPct: 85, consecutiveYearsSameMainCrop: 1, landscapeElementRemovedOrHedgeCutInBreedingBan: false,
    }
    expect(refusedFor(() => evaluateGaecCapConditionality(gaec))).toEqual(['winterPloughingPerformedDecToFeb'])
    expect(evaluateGaecCapConditionality({ ...gaec, erosionClass: 'none' }).compliant).toBe(true)
    const seed = { lotOrBatchName: 'L', isRegulatedPlantMaterial: false, quarantinePestSuspected: false, isFarmSavedSeedNachbau: true, releasesBiologicalControlAgent: false }
    expect(refusedFor(() => evaluateSeedAndBiocontrolCompliance(seed))).toEqual(['isProtectedHybridVariety'])
  })

  test('an acute dose nobody gave is not "no withdrawal needed"', () => {
    const residue = {
      lotCode: 'L', cropName: 'Wheat', activeSubstance: 'tebuconazole', measuredResidueMgPerKg: 0.05, statutoryEuMrlMgPerKg: 0.3, substanceAuthorisedForCrop: true,
      infantOrBabyFoodContract: false, oneStepBackForwardTraceabilityVerified: true,
    }
    expect(evaluateMrlResidueCompliance(residue)).toMatchObject({ rasffNotificationArt19Required: null, notAssessed: [expect.stringContaining('arfdUtilizationPct')] })
    expect([40, 120].map(arfdUtilizationPct => evaluateMrlResidueCompliance({ ...residue, arfdUtilizationPct }).rasffNotificationArt19Required)).toEqual([false, true])
  })

  test('mode-of-action groups are compared however they are written', () => {
    const rotation = (plannedMoaGroup: string, ...priorSeasonMoaGroups: string[]) => evaluateIpmCompliance({
      parcelName: 'N', targetPestOrWeed: 'T', preventiveCulturalMeasuresDocumented: true, fieldMonitoringCompleted: true, economicDamageThresholdExceeded: true, nonChemicalAlternativeEvaluated: true,
      doseMinimizedOrSpotTreated: true, plannedMoaGroup, priorSeasonMoaGroups, operatorPpeVerified: true, cabCat4FilterRequired: false, reentryNoticePostedForWorkers: true,
    })
    for (const [planned, prior] of [['FRAC 3', 'FRAC-3'], ['FRAC 3', '3'], ['FRAC 03', 'Frac Gruppe 3'], ['HRAC B', 'HRAC 2'], ['IRAC 4A', 'IRAC 4C']] as const)
      expect([planned, prior, rotation(planned, prior).resistanceRotationRisk]).toEqual([planned, prior, 'high_consecutive_moa'])
    for (const [planned, prior] of [['FRAC 3', 'FRAC 7'], ['HRAC 3', 'FRAC 3'], ['FRAC M5', 'FRAC 5']] as const)
      expect([planned, prior, rotation(planned, prior).resistanceRotationRisk, rotation(planned, prior).compliant]).toEqual([planned, prior, 'low', true])
    for (const [planned, prior] of [['FRAC 3', 'unknown'], ['FRAC 3', ''], ['azole', 'FRAC 7']] as const)
      expect([planned, prior, rotation(planned, prior).resistanceRotationRisk, rotation(planned, prior).compliant]).toEqual([planned, prior, 'not_assessed', false])
  })
})

describe('a privacy audit without the fact that decides it', () => {
  test('incident hours, consent age, the DPO\'s other role and an ended proceeding are asked for', () => {
    const incident = {
      entityName: 'Hof', employeeCount: 3, annualTurnoverEur: 400_000, isFoodProductionOrSupplyChainEntity: true, significantIncidentActive: true, personalDataAlsoCompromised: true,
      mfaAndImmutableBackupsVerified: true, supplyChainVendorRiskAssessed: true,
    }
    expect(refusedFor(() => evaluateNis2AndGdprIncident(incident))).toEqual(['hoursSinceIncidentAwareness'])
    expect([72, 73].map(hoursSinceIncidentAwareness => evaluateNis2AndGdprIncident({ ...incident, hoursSinceIncidentAwareness }).compliant)).toEqual([true, false])
    // Nothing has to be reported, so no deadline runs.
    expect(evaluateNis2AndGdprIncident({ ...incident, personalDataAlsoCompromised: false }).compliant).toBe(true)

    const consent = { workflowName: 'W', reliesOnConsent: true, consentGranularAndUnbundled: true, preTickedBoxesAbsent: true, withdrawalAsEasyAsOptIn: true, proofOfConsentVersionLogged: true, automatedDecisionSignificantEffect: false }
    expect(refusedFor(() => evaluateGdprConsentAndArt22(consent))).toEqual(['dataSubjectMinAgeYears'])
    expect([16, 15].map(dataSubjectMinAgeYears => evaluateGdprConsentAndArt22({ ...consent, dataSubjectMinAgeYears }).compliant)).toEqual([true, false])

    const dpo = { staffAutomatedPersonalDataCount: 25, dpiaRequiredActivityActive: false, largeScaleSystematicMonitoringOrArt9: false, dpoDesignated: true, dpoContactPublishedArt37_7: true, dpoNotifiedToSupervisoryAuthority: true }
    expect(refusedFor(() => evaluateGdprDpoDuty(dpo))).toEqual(['dpoIsOwnerManagingDirectorOrItHead'])
    expect(evaluateGdprDpoDuty({ ...dpo, dpoIsOwnerManagingDirectorOrItHead: false }).compliant).toBe(true)

    const held = { recordClass: 'perimeter_cctv_clip' as const, configuredRetentionDays: 60, legalHoldActive: true, legalHoldCaseRef: 'AZ-1', erasureRequestReceived: false, restrictedToArchiveOnlyDuringOverride: true }
    expect(refusedFor(() => evaluateRetentionAndLegalHold(held))).toEqual(['underlyingProceedingClosed'])
    expect(evaluateRetentionAndLegalHold({ ...held, underlyingProceedingClosed: false })).toMatchObject({ compliant: true, recommendedAction: 'preserve_legal_hold' })
  })
})

test('a cubicle short and a cow too many at the trough are not rounded away', () => {
  const herd = (usableCubicleCount: number, drinkingTroughCount: number, cowCount = 250) => evaluateCattleWelfare({
    cowCount, usableCubicleCount, calvingBoxCount: 10, calvingBoxMinAreaM2: 12, drinkingTroughCount, electroTrainerKuhtrainerInstalled: false, onPasture: false, ambientTempC: 12,
    monthsSinceLastHoofTrimming: 2, lameCowsPercent: 1,
  })
  expect([herd(250, 13).compliant, herd(249, 13).compliant, herd(249, 13).cubicleToCowRatio]).toEqual([true, false, 0.99])
  // 501 cows at 25 troughs are 20.04 to each.
  expect([herd(501, 25, 501).compliant, herd(501, 25, 501).cowsPerDrinkingTrough, herd(500, 25, 500).compliant]).toEqual([false, 20.1, true])
})
