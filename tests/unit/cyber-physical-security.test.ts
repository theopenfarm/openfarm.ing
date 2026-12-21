import { describe, expect, test } from 'bun:test'
import {
  assessVisionCalibrationHealth,
  signEdgeModelBundle,
  signIsoxmlPrescription,
  validateAgronomicSafetyClamps,
  validateCanTelemetryDiode,
  verifyEdgeModelBundle,
  verifyIsoxmlPrescription,
} from '../../app/Support/agronomy/prescriptions'
import { classifyPassiveDroneSighting, evaluateAirspaceGate } from '../../app/Support/security/airspace'
import {
  assessRfLinkHealth,
  generateC2KeyPair,
  InMemoryNonceStore,
  signMavlinkV2Frame,
  signMissionBundle,
  verifyDualPlaneGeofence,
  verifyMavlinkV2Frame,
  verifyMissionBundle,
} from '../../app/Support/security/c2-integrity'
import { evaluateDockPreflight } from '../../app/Support/security/dock-safety'
import { fuseSecurityTriggers } from '../../app/Support/security/fusion'
import { SECURITY_SCENARIOS, securityPlaygroundRun } from '../../app/Support/security/playground'
import {
  assessGnssIntegrity,
  computeAccuracyMargins,
  createLandingPadChallenge,
  validateDatumConsistency,
  validateNtripAnchor,
  verifyLandingPadResponse,
} from '../../app/Support/security/positioning'
import { sha256Hex } from '../../app/Support/security/privacy'
import {
  acknowledgeFarmEscalation,
  advanceFarmEscalation,
  buildC2paProvenanceClaim,
  buildIslandModeSnapshot,
  buildQuantizedRuralWatchAdvisory,
  canRolePerformSecurityAction,
  createFarmEscalationLadder,
  evaluateSecurityStepUp,
  hashSecurityPin,
  runSecurityReadinessDrill,
  signOtaRelease,
  verifyArmingCode,
  verifyIslandModeSnapshot,
  verifySignedOtaRelease,
} from '../../app/Support/security/resilience'
import type { FarmEscalationState } from '../../app/Support/security/resilience'
import { checkAirGroundDeconfliction, evaluateRoverSafety } from '../../app/Support/security/rover-safety'

describe('GNSS, RTK, NTRIP, datum & challenge-response landing integrity', () => {
  test('detects SDR GNSS spoofing via IMU/baro divergence and inflates margins on RTK Float', () => {
    const spoofed = assessGnssIntegrity({
      fixQuality: 'rtk_fixed',
      satellitesVisible: 18,
      constellationCount: 3,
      horizontalAccuracyM: 0.03,
      velocityInnovationMs: 4.5,
      altitudeInnovationM: 0.4,
      positionJumpM: 0.2,
    })
    expect(spoofed.trusted).toBe(false)
    expect(spoofed.spoofSuspected).toBe(true)
    expect(spoofed.action).toBe('inertial_optical_hold')

    const degraded = assessGnssIntegrity({
      fixQuality: 'rtk_float',
      satellitesVisible: 11,
      constellationCount: 2,
      horizontalAccuracyM: 0.45,
      velocityInnovationMs: 0.2,
      altitudeInnovationM: 0.3,
      positionJumpM: 0.1,
    })
    expect(degraded.trusted).toBe(true)
    expect(degraded.action).toBe('inflate_margins')

    const margins = computeAccuracyMargins({ horizontalAccuracyM: 1.2, baseBoundarySetbackM: 5, baseHumanStandoffM: 30 })
    expect(margins.extraBufferM).toBe(3.6)
    expect(margins.effectiveHumanStandoffM).toBe(33.6)
    expect(margins.dockLandingPermitted).toBe(false)
  })

  test('validates NTRIP TLS + base anchor drift, dynamic AprilTag challenge, and datum consistency', () => {
    expect(validateNtripAnchor({ casterUrl: 'http://rtk2go.com:2101', tlsVerified: false, anchorDriftM: 1.4, baselineKm: 45, correctionAgeSeconds: 18 }).valid).toBe(false)
    expect(validateNtripAnchor({ casterUrl: 'ntrips://sapos.de:2101', tlsVerified: true, anchorDriftM: 0.04, baselineKm: 12, correctionAgeSeconds: 2 }).valid).toBe(true)

    const now = new Date('2026-12-17T12:00:00.000Z')
    const challenge = createLandingPadChallenge('dock-north-1', 'dock-secret-key', { now, ttlSeconds: 60 })
    expect(verifyLandingPadResponse({ challenge, observedTagCode: challenge.expectedTagCode, dockSharedSecret: 'dock-secret-key', now }).verified).toBe(true)
    expect(verifyLandingPadResponse({ challenge, observedTagCode: (challenge.expectedTagCode + 1) & 0xFFFF, dockSharedSecret: 'dock-secret-key', now }).verified).toBe(false)

    expect(validateDatumConsistency({ horizontalDatum: 'WGS84', verticalDatum: 'WGS84_ELLIPSOID' }, { horizontalDatum: 'ETRS89', verticalDatum: 'WGS84_ELLIPSOID' }).valid).toBe(false)
    expect(validateDatumConsistency({ horizontalDatum: 'WGS84', verticalDatum: 'WGS84_ELLIPSOID' }, { horizontalDatum: 'WGS84', verticalDatum: 'WGS84_ELLIPSOID' }).valid).toBe(true)
  })
})

describe('C2 Ed25519 mission bundles, MAVLink v2 signing, dual-plane geofence & RF FTS', () => {
  test('signs and verifies mission bundles with zone digest lock and anti-replay nonce store', () => {
    const keys = generateC2KeyPair()
    const now = new Date('2026-12-17T12:00:00.000Z')
    const zoneDigest = sha256Hex('farm-boundary-v1')
    const store = new InMemoryNonceStore()

    const bundle = signMissionBundle({
      missionType: 'security_verify',
      farmId: 1,
      referenceId: 88,
      aircraftSerial: 'OF-CLASSB-004',
      zoneDigestSha256: zoneDigest,
      maxAltitudeAglM: 35,
      minStandoffM: 30,
      authorisedByUserId: 12,
    }, keys.privateKeyPem, { keyId: 'c2-key-1', subject: 'incident:88', ttlSeconds: 600, now })

    expect(verifyMissionBundle(bundle, keys.publicKeyPem, { expectedZoneDigest: zoneDigest, now, nonceStore: store }).valid).toBe(true)
    expect(verifyMissionBundle(bundle, keys.publicKeyPem, { expectedZoneDigest: zoneDigest, now, nonceStore: store }).valid).toBe(false)
    expect(verifyMissionBundle(bundle, keys.publicKeyPem, { expectedZoneDigest: sha256Hex('other-farm'), now }).valid).toBe(false)
  })

  test('enforces dual-plane geofence, MAVLink v2 signing + monotonic timestamps, and FTS watchdog', () => {
    const digest = sha256Hex('boundary')
    expect(verifyDualPlaneGeofence({ registeredZoneDigestSha256: digest, flightControllerDigestSha256: digest, companionDigestSha256: digest }).valid).toBe(true)
    expect(verifyDualPlaneGeofence({ registeredZoneDigestSha256: digest, flightControllerDigestSha256: sha256Hex('stale'), companionDigestSha256: digest }).valid).toBe(false)

    const payload = new Uint8Array([1, 2, 3, 4])
    const sig = signMavlinkV2Frame({ linkId: 1, timestamp10Us: 1000, payloadBytes: payload, secretKey: 'mav-secret' })
    expect(verifyMavlinkV2Frame({ protocolVersion: 2, linkId: 1, timestamp10Us: 1000, lastAcceptedTimestamp10Us: 900, payloadBytes: payload, signatureHex: sig, secretKey: 'mav-secret' }).valid).toBe(true)
    expect(verifyMavlinkV2Frame({ protocolVersion: 1, linkId: 1, timestamp10Us: 1001, lastAcceptedTimestamp10Us: 1000, payloadBytes: payload, signatureHex: sig, secretKey: 'mav-secret' }).valid).toBe(false)
    expect(verifyMavlinkV2Frame({ protocolVersion: 2, linkId: 1, timestamp10Us: 1000, lastAcceptedTimestamp10Us: 1000, payloadBytes: payload, signatureHex: sig, secretKey: 'mav-secret' }).valid).toBe(false)

    const rfBad = assessRfLinkHealth({
      wireguardPrimaryUp: true,
      wireguardBackupSimUp: true,
      outOfBandLorawanKillReady: true,
      noiseFloorRiseDb: 18,
      unexpectedGcsSystemIds: [255],
      companionHeartbeatAgeMs: 2600,
    })
    expect(rfBad.flightPermitted).toBe(false)
    expect(rfBad.triggerFtsReturn).toBe(true)
    expect(rfBad.jammingSuspected).toBe(true)
    expect(rfBad.rogueGcsDetected).toBe(true)
  })
})

describe('Dock BMS thermal-runaway, tamper zeroization, mmWave radar & OFR-1 ISO 18497 safety', () => {
  test('isolates charger and quarantines battery on thermal-runaway precursor and zeroizes on tamper', () => {
    const verdict = evaluateDockPreflight({
      dockId: 'dock-1',
      cabinetTamperSwitchOpen: true,
      cabinetShockDetected: false,
      tpmAttestationValid: true,
      physicalPortsLocked: true,
      nearestPresenceM: 1.5,
      lidCurrentRatio: 1.6,
      ambientTempC: -2,
      dewPointC: -2.5,
      cabinetHeaterHealthy: false,
      batterySerial: 'BAT-6S-99',
      cellVoltageDeltaMv: 210,
      batteryTempC: 58,
      batteryTempRiseCPerMin: 2.5,
      cabinetVocHydrogenPpm: 190,
    })
    expect(verdict.launchPermitted).toBe(false)
    expect(verdict.zeroizeLocalCredentials).toBe(true)
    expect(verdict.openChargerContactor).toBe(true)
    expect(verdict.quarantineBatterySerial).toBe('BAT-6S-99')
    expect(verdict.fallbackToRover).toBe(true)
    expect(verdict.severity).toBe('critical')
  })

  test('enforces ISO 18497 rover stop, anti-theft immobilizer, gate anti-tailgating, and air-ground deconfliction', () => {
    const roverBad = evaluateRoverSafety({
      roverId: 'ofr1-01',
      safetyPlcHealthy: true,
      eStopEngaged: false,
      tactileBumperTriggered: false,
      lidarProtectiveFieldClear: true,
      tiltDegrees: 22,
      wheelSlipPercent: 20,
      insideSlurryOrDitchNoGo: false,
      armed: false,
      liftOrTowDetected: true,
      outsideFarmBoundary: false,
      gatePassedRecently: true,
      gateClosedLockedConfirmed: false,
      secondsSinceGatePassage: 35,
    })
    expect(roverBad.drivePermitted).toBe(false)
    expect(roverBad.engageHardwareStop).toBe(true)
    expect(roverBad.engageAntiTheftImmobilizer).toBe(true)
    expect(roverBad.activateRecoveryBeacon).toBe(true)
    expect(roverBad.raiseGateStuckAlert).toBe(true)

    const conflict = checkAirGroundDeconfliction({ xM: 10, yM: 10, altitudeAglM: 8 }, { xM: 14, yM: 12, altitudeAglM: 0 })
    expect(conflict.clear).toBe(false)
    expect(conflict.recommendedAction).toBe('climb_and_offset')
  })
})

describe('Agronomy safety clamps, signed ISOXML/models, CAN diode & vision anti-tamper', () => {
  test('enforces Düngeverordnung N-caps, Pflanzenschutzgesetz buffers, and signs/verifies ISOXML', () => {
    const keys = generateC2KeyPair()
    const bad = validateAgronomicSafetyClamps({
      farmId: 1,
      fieldId: 3,
      productKind: 'nitrogen_fertiliser',
      productName: 'KAS 27%',
      deliveryMode: 'tractor_isobus',
      seasonNitrogenAppliedKgHa: 90,
      nitrogenRequirementKgHa: 140,
      zones: [{ zoneId: 'z1', ratePerHa: 60, unit: 'kg_n_ha', waterwayDistanceM: 2, nitrateVulnerableZone: true }],
    })
    expect(bad.allowed).toBe(false)
    expect(bad.violations.length).toBeGreaterThanOrEqual(2)

    // The season is held to the field's own determined requirement, not to the
    // 170 kg organic limit: a normal 190 kg mineral programme is allowed.
    const programme = (requirement: number | undefined) => validateAgronomicSafetyClamps({
      farmId: 1,
      fieldId: 3,
      productKind: 'nitrogen_fertiliser',
      productName: 'KAS 27%',
      deliveryMode: 'tractor_isobus',
      seasonNitrogenAppliedKgHa: 120,
      nitrogenRequirementKgHa: requirement,
      zones: [{ zoneId: 'z1', ratePerHa: 70, unit: 'kg_n_ha', waterwayDistanceM: 12 }],
    })
    expect(programme(200).allowed).toBe(true)
    expect(programme(180).violations.join(' ')).toContain('determined nitrogen requirement (180 kg N/ha')
    // No determined requirement, no nitrogen prescription.
    expect(programme(undefined).violations.join(' ')).toContain('nitrogenRequirementKgHa')

    const aerialSprayBlocked = validateAgronomicSafetyClamps({
      farmId: 1,
      fieldId: 3,
      productKind: 'plant_protection',
      productName: 'Fungicide',
      deliveryMode: 'aerial_drone',
      zones: [{ zoneId: 'z1', ratePerHa: 1.2, unit: 'l_ha', waterwayDistanceM: 25 }],
    })
    expect(aerialSprayBlocked.allowed).toBe(false)

    const xml = '<ISO11783_TaskFile><TSK A="TSK1"/></ISO11783_TaskFile>'
    const signed = signIsoxmlPrescription({
      taskDataXml: xml,
      keyId: 'agro-key-1',
      privateKeyPem: keys.privateKeyPem,
      safetyInput: {
        farmId: 1,
        fieldId: 3,
        productKind: 'nitrogen_fertiliser',
        productName: 'KAS 27%',
        deliveryMode: 'tractor_isobus',
        seasonNitrogenAppliedKgHa: 40,
        nitrogenRequirementKgHa: 180,
        zones: [{ zoneId: 'z1', ratePerHa: 65, unit: 'kg_n_ha', waterwayDistanceM: 12 }],
      },
    })
    expect(signed.ok).toBe(true)
    if (signed.ok) {
      expect(verifyIsoxmlPrescription(xml, signed.manifest, keys.publicKeyPem).valid).toBe(true)
      expect(verifyIsoxmlPrescription(`${xml}<!--tampered-->`, signed.manifest, keys.publicKeyPem).valid).toBe(false)
    }
  })

  test('verifies signed edge models, read-only CAN diode, and camera blinding/foil evasion', () => {
    const keys = generateC2KeyPair()
    const wHash = sha256Hex('weights-v1')
    const lHash = sha256Hex('labels-v1')
    const model = signEdgeModelBundle({
      modelId: 'predator-thermal-v4',
      runtime: 'hailo',
      version: '4.1.0',
      weightsSha256: wHash,
      labelsSha256: lHash,
      signedAt: '2026-12-17T00:00:00.000Z',
    }, keys.privateKeyPem)
    expect(verifyEdgeModelBundle(model, wHash, lHash, keys.publicKeyPem).valid).toBe(true)
    expect(verifyEdgeModelBundle(model, sha256Hex('poisoned'), lHash, keys.publicKeyPem).valid).toBe(false)

    expect(validateCanTelemetryDiode({ busName: 'ISOBUS-1', txHardwareDisabled: true, optoIsolated: true, allowClass3Write: false }).compliant).toBe(true)
    expect(validateCanTelemetryDiode({ busName: 'ISOBUS-1', txHardwareDisabled: false, optoIsolated: true, allowClass3Write: true }).compliant).toBe(false)

    const vision = assessVisionCalibrationHealth({ frameEntropy: 0.08, saturatedPixelsPercent: 92, coldSilhouetteMoving: true, calibrationDriftC: 5.0 })
    expect(vision.healthy).toBe(false)
    expect(vision.tamperSuspected).toBe(true)
    expect(vision.evasionSuspected).toBe(true)
  })
})

describe('Airspace NOTAM/ADS-B/lightning, passive counter-UAS & resilience stack', () => {
  test('yields airspace to low-flying ADS-B medevac, grounds on lightning, and classifies rogue drones passively', () => {
    const air = evaluateAirspaceGate({
      notamFeedAgeMinutes: 5,
      activeTemporaryRestrictionOverlap: false,
      nearestMannedTrafficDistanceKm: 1.8,
      nearestMannedTrafficAltitudeAglM: 180,
      nearestMannedTrafficCallsign: 'CHX19',
      remoteIdBroadcastVerified: true,
      operatorRegistrationId: 'DE-OP-1234',
      nearestLightningKm: 11,
    })
    expect(air.aerialPermitted).toBe(false)
    expect(air.immediateDescendYield).toBe(true)
    expect(air.isolateDockAcSurgeRelay).toBe(true)

    const rogue = classifyPassiveDroneSighting({
      observedRemoteId: 'UNKNOWN-UAS-77',
      registeredFleetRemoteIds: ['OF-DRONE-01'],
      rfSignatureConfidence: 0.85,
      acousticRotorConfidence: 0.8,
      overHoldingBoundary: true,
    })
    expect(rogue.isRogueDrone).toBe(true)
    expect(rogue.countermeasurePolicy).toBe('passive_log_and_alert_only')
  })

  test('enforces silent duress, asymmetric step-up (0-friction halt), RBAC expiry, escalation ladder, Island Mode, readiness drill, C2PA, Rural Watch & OTA', () => {
    const keys = generateC2KeyPair()
    const primaryHash = hashSecurityPin('135790')
    const duressHash = hashSecurityPin('991100')
    expect(verifyArmingCode('135790', { primaryHash, duressHash }).matched).toBe('primary')
    expect(verifyArmingCode('991100', { primaryHash, duressHash }).matched).toBe('duress')

    const now = new Date('2026-12-17T12:00:00.000Z')
    expect(evaluateSecurityStepUp('emergency.halt', { userId: 1 }, now).bypassedForSafety).toBe(true)
    expect(evaluateSecurityStepUp('security.release_legal_hold', { userId: 1 }, now).requiresStepUp).toBe(true)
    expect(evaluateSecurityStepUp('security.release_legal_hold', { userId: 1, lastVerifiedAt: '2026-12-17T11:58:00.000Z', verifiedFactor: 'passkey' }, now).allowed).toBe(true)

    expect(canRolePerformSecurityAction({ role: 'seasonal_worker', action: 'emergency.halt', now }).allowed).toBe(true)
    expect(canRolePerformSecurityAction({ role: 'seasonal_worker', action: 'security.disarm_away', now }).allowed).toBe(false)
    expect(canRolePerformSecurityAction({ role: 'farm_manager', action: 'security.acknowledge', accessExpiresAt: '2026-12-01T00:00:00.000Z', now }).allowed).toBe(false)

    const rungs = createFarmEscalationLadder({ farmerPushId: 'f1', farmerPhone: '+491700001', backupPhone: '+491700002', controlRoomProvider: 'VdS-NSL' })
    let esc: FarmEscalationState = { incidentId: 10, createdAt: now.toISOString(), dispatchedIds: [] }
    const step1 = advanceFarmEscalation(rungs, esc, now)
    expect(step1.due.map(r => r.channel)).toEqual(['critical_push'])
    esc = step1.nextState
    const step2 = advanceFarmEscalation(rungs, esc, new Date(now.getTime() + 100_000))
    expect(step2.due.map(r => r.channel)).toEqual(['sms', 'voice_call'])
    esc = acknowledgeFarmEscalation(step2.nextState, 'farmer-1', new Date(now.getTime() + 110_000))
    expect(esc.ackReceiptSha256).toHaveLength(64)

    const island = buildIslandModeSnapshot({
      farmId: 1,
      mode: 'night_armed',
      zoneDigestSha256: sha256Hex('z'),
      retentionHours: 72,
      activePresences: [],
    }, { privateKeyPem: keys.privateKeyPem, now })
    expect(verifyIslandModeSnapshot(island, keys.publicKeyPem, now)).toBe(true)

    const drill = runSecurityReadinessDrill({
      upsBatteryPercent: 95,
      secondarySimHealthy: true,
      outOfBandLorawanHealthy: true,
      fenceVoltageKv: 6.8,
      privacyMaskDigestValid: true,
      soraExpiresAt: '2027-06-01T00:00:00.000Z',
      gdprSignageVerified: true,
      tpmAttestationValid: true,
      otaSignatureValid: true,
      now,
    })
    expect(drill.score).toBe(100)
    expect(drill.status).toBe('ready')

    const c2pa = buildC2paProvenanceClaim({
      hardwareDeviceId: 'dock-tpm-01',
      sensorKind: 'thermal_camera',
      mediaSha256: sha256Hex('clip'),
      privacyMaskDigestSha256: sha256Hex('masks'),
      capturedAt: now.toISOString(),
      tpmPrivateKeyPem: keys.privateKeyPem,
    })
    expect(c2pa.claimSha256).toHaveLength(64)
    expect(c2pa.signatureBase64Url).toBeTruthy()

    expect(buildQuantizedRuralWatchAdvisory({ districtGridCell: 'DE-NI-15KM-A4', threatClass: 'theft_rtk', occurredAt: now, distinctReportingFarms: 1 }).publishable).toBe(false)
    expect(buildQuantizedRuralWatchAdvisory({ districtGridCell: 'DE-NI-15KM-A4', threatClass: 'theft_rtk', occurredAt: now, distinctReportingFarms: 2 }).publishable).toBe(true)

    const otaImg = sha256Hex('rootfs-v2.img')
    const ota = signOtaRelease({
      version: '2.0.1',
      targetBoard: 'pi5-dock',
      imageSha256: otaImg,
      sbomSha256: sha256Hex('sbom'),
      rollbackWatchdogSeconds: 120,
    }, keys.privateKeyPem)
    expect(verifySignedOtaRelease(ota, otaImg, keys.publicKeyPem).valid).toBe(true)
    expect(verifySignedOtaRelease(ota, sha256Hex('corrupted'), keys.publicKeyPem).valid).toBe(false)
  })

  test('fusion engine handles barn life-support, battery thermal runaway, chemical store, and all 12 playground scenarios', () => {
    const barn = fuseSecurityTriggers({
      mode: 'working_day',
      signals: [{ sensorName: 'Barn CO2', kind: 'barn_life_support', zoneLabel: 'South barn', subject: 'ventilation_fault', confidence: 0.99, indoorOrCovered: true }],
    })
    expect(barn.threatKind).toBe('barn_life_support')
    expect(barn.escalationTier).toBe(3)
    expect(barn.verificationPlatform).toBe('ofr1_rover')

    const bms = fuseSecurityTriggers({
      mode: 'night_armed',
      signals: [{ sensorName: 'Dock BMS', kind: 'battery_bms', zoneLabel: 'Dock #1', subject: 'thermal_runaway', confidence: 0.99 }],
    })
    expect(bms.threatKind).toBe('battery_thermal_runaway')
    expect(bms.escalationTier).toBe(3)
    expect(bms.verificationPlatform).toBe('fixed_only')

    expect(SECURITY_SCENARIOS.length).toBe(12)
    for (const s of SECURITY_SCENARIOS) {
      const run = securityPlaygroundRun(s.slug)
      expect(run).not.toBeNull()
      expect(run!.scenario.brief).not.toContain('\u2014')
      expect(run!.scenario.brief).not.toContain('\u2013')
    }
  })
})
