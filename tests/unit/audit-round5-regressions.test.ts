import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { composeWeeklyHoldingDigest } from '../../app/Mail/WeeklyHoldingDigest'
import { evaluateBeeProtectionB1B4 } from '../../app/Support/agronomy/bee-protection-b1b4'
import { evaluateColdChainReefer } from '../../app/Support/agronomy/cold-chain-reefer'
import { buildEudrAndCarbonDds } from '../../app/Support/agronomy/eudr-carbon'
import { calculateGrainDrying, estimateGrainEmcPct } from '../../app/Support/agronomy/grain-drying'
import { evaluateGypsumLime } from '../../app/Support/agronomy/gypsum-lime'
import { generateSignedIsoxmlBundle } from '../../app/Support/agronomy/isoxml'
import { evaluateOrchardFrostPlan } from '../../app/Support/agronomy/orchard-frost'
import { evaluateSilageAndBiogas } from '../../app/Support/agronomy/silage-biogas'
import { evaluateSiloCo2Aeration } from '../../app/Support/agronomy/silo-co2-aeration'
import { evaluateSoilSensorCalibration } from '../../app/Support/agronomy/soil-sensor-cal'
import { evaluateFuelTankAwsv } from '../../app/Support/fleet/fuel-tank-awsv'
import { evaluatePumpHydraulics } from '../../app/Support/fleet/pump-hydraulics'
import { computeEasaLuhnMod36CheckChar, evaluateEasaRemoteId, verifyEasaOperatorIdChecksum } from '../../app/Support/fleet/remote-id'
import { computeGeodesicHectares, parseParcelBoundary } from '../../app/Support/geospatial/parcel-import'
import { distanceCompensatedSpeakerSplDb } from '../../app/Support/herding/acoustics'
import { evaluateAquaculturePond } from '../../app/Support/herding/aquaculture-pond'
import { evaluateLivestockTransport } from '../../app/Support/herding/livestock-transport'
import { toFlightSetpoint } from '../../app/Support/herding/setpoint'
import { computeHalfYearTherapyFrequency } from '../../app/Support/herding/veterinary-withdrawal'
import { buildSignedHoldingWebhook, isBlockedSsrfHost } from '../../app/Support/integrations/webhooks'
import { buildHoldingCalendarIcs, buildOpenApi31Spec } from '../../app/Support/interoperability'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { evaluateHoldingAbac } from '../../app/Support/security/abac-bulkhead'
import { lockHoldingCommitment, revealHoldingCommitment } from '../../app/Support/security/commit-reveal-lock'
import { checkIslandBloomRevoked } from '../../app/Support/security/dpop-bloom'
import { stripJpegExif, stripPngMetadata } from '../../app/Support/security/evidence-sanitizer'
import { mintHoldingMacaroon, verifyHoldingMacaroon } from '../../app/Support/security/macaroon-delegation'
import { combineHoldingRecoveryShares, splitHoldingRecoveryKey } from '../../app/Support/security/shamir-key-transparency'

describe('Round 5 Audit Regressions (Sections 2-5)', () => {
  it('enforces Shamir integrity commitment and rejects corrupted shares (#55)', () => {
    const shares = splitHoldingRecoveryKey('openfarming-recovery-master-2026', 3, 2)
    expect(combineHoldingRecoveryShares([shares[0]!, shares[1]!])).toBe('openfarming-recovery-master-2026')
    // Another last byte than the one it has, whichever that is.
    const { dataHex } = shares[1]!
    const corrupted = { ...shares[1]!, dataHex: `${dataHex.slice(0, -2)}${dataHex.endsWith('ff') ? '00' : 'ff'}` }
    expect(() => combineHoldingRecoveryShares([shares[0]!, corrupted])).toThrow(/integrity|commitment|corrupt/i)
  })

  it('strips PNG metadata chunks and JPEG post-EOI trailers (#56)', () => {
    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    const makeChunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length)
      const dv = new DataView(out.buffer)
      dv.setUint32(0, data.length, false)
      for (let i = 0; i < 4; i++)
        out[4 + i] = type.charCodeAt(i)
      out.set(data, 8)
      return out
    }
    const png = new Uint8Array([
      ...sig,
      ...makeChunk('IHDR', new Uint8Array(13)),
      ...makeChunk('tEXt', new TextEncoder().encode('GPS\x0048.62,12.18')),
      ...makeChunk('IEND', new Uint8Array(0)),
    ])
    const cleaned = stripPngMetadata(png)
    expect(cleaned.strippedSegments).toBe(1)
    expect(new TextDecoder().decode(cleaned.bytes)).not.toContain('48.62')

    const jpg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x02, 0xFF, 0xD9, 0x41, 0x42, 0x43])
    const strippedJpg = stripJpegExif(jpg)
    expect(strippedJpg.bytes.length).toBe(8)
    expect(strippedJpg.bytes[6]).toBe(0xFF)
    expect(strippedJpg.bytes[7]).toBe(0xD9)
  })

  it('allows zero-friction authenticated emergency_halt in ABAC, preserves commit-reveal on mistyped reveal, enforces Bloom byte length, and checks macaroon location (#60-#63)', () => {
    const haltVerdict = evaluateHoldingAbac({
      subject: {
        role: 'owner',
        farmId: 1,
        mfaVerified: false,
      },
      resource: {
        farmId: 1,
        classification: 'critical_infra',
      },
      action: 'emergency_halt',
      localHour24: 3,
    })
    expect(haltVerdict.allowed).toBe(true)

    const farmId = 99001
    const locked = lockHoldingCommitment({
      farmId,
      label: 'Dock rotation',
      category: 'mission_plan',
      payload: { dock: 'dock-1', nonce: 1 },
      actor: 'tester',
    })
    const wrongReveal = revealHoldingCommitment({
      farmId,
      commitmentId: locked.record.id,
      saltHex: locked.saltHex,
      payload: { dock: 'dock-2', nonce: 1 },
      actor: 'tester',
    })
    expect(wrongReveal.valid).toBe(false)
    const rightReveal = revealHoldingCommitment({
      farmId,
      commitmentId: locked.record.id,
      saltHex: locked.saltHex,
      payload: { dock: 'dock-1', nonce: 1 },
      actor: 'tester',
    })
    expect(rightReveal.ok).toBe(true)
    expect(rightReveal.valid).toBe(true)

    expect(checkIslandBloomRevoked('key-1', Buffer.from([0]).toString('base64'), 2048, 4)).toBe(true)

    const rootKey = Buffer.alloc(32, 7)
    const mac = mintHoldingMacaroon({ farmId: 42, subject: 'fmis-reader', caveats: ['action=read'], expiresInMs: 300_000, rootKey })
    expect(verifyHoldingMacaroon(mac, { farmId: 42, action: 'read' }, rootKey).valid).toBe(true)
    const wrongLocation = { ...mac, location: 'evil.example' }
    const relocated = verifyHoldingMacaroon(wrongLocation, { farmId: 42, action: 'read' }, rootKey)
    expect(relocated.valid).toBe(false)
    expect(relocated.reason).toMatch(/location/i)
  })

  it('blocks SSRF IANA reserved ranges 192.0.0.0/24 and 192.88.99.0/24 and emits RFC 9421 sig1_prev on rotation (#53, #139)', () => {
    expect(isBlockedSsrfHost('192.0.0.1')).toBe(true)
    expect(isBlockedSsrfHost('192.88.99.1')).toBe(true)

    const signed = buildSignedHoldingWebhook({
      url: 'https://hooks.example.com/events',
      secret: 'current-secret-32-chars-minimum-0001',
      previousSecret: 'previous-secret-32-chars-minimum-000',
    }, 'holding.test', { ok: true })
    expect(signed.headers['Signature-Input']).toContain('sig1=')
    expect(signed.headers['Signature-Input']).toContain('sig1_prev=')
    expect(signed.headers.Signature).toContain('sig1=:')
    expect(signed.headers.Signature).toContain('sig1_prev=:')
  })

  it('fixes grain drying ASAE EMC fog lockout, herding speaker mute/downwind, setpoint vertical rate-limit, and pump hydraulics (#67-#71)', () => {
    const fogEmc = estimateGrainEmcPct(10, 98, false)
    expect(fogEmc).toBeGreaterThan(22)
    const dryFog = calculateGrainDrying({
      crop: 'wheat',
      wetTonnes: 50,
      initialMoisturePct: 19,
      targetMoisturePct: 14.5,
      ambientTempC: 10,
      ambientRhPct: 98,
    })
    expect(dryFog.ambientAerationSafe).toBe(false)

    // Required 1 m SPL below 62 dB(A) with downwind propagation mutes (0) instead of clamping upward
    const muted = distanceCompensatedSpeakerSplDb(10, 34, 46, 38, 5.4)
    expect(muted).toBe(0)

    const sp = toFlightSetpoint(
      {
        target: { x: 0.5, y: 0.5 },
        altitudeM: 12,
        maxSpeedMs: 4,
        speaker: { active: false, spl1mDb: 0 },
        visualStealth: { downwardLedsOff: true, gimbalMode: 'passive_optical' },
        hold: false,
      } as any,
      {
        minAltitudeM: 12,
        maxAltitudeM: 22,
        maxDroneSpeedMs: 5,
        maxClimbRateMs: 2,
        maxDescentRateMs: 1.5,
      } as any,
      {
        tickSeconds: 1,
        metresPerUnit: 100,
        origin: { x: 0.5, y: 0.5 },
        currentDrone: { x: 0.5, y: 0.5 },
        currentAltitudeM: 35,
      },
      { x: 0.7, y: 0.5 },
    )
    expect(sp.velUpMs).toBeGreaterThanOrEqual(-1.51)

    const pump = evaluatePumpHydraulics({
      flowRateM3PerHour: 40,
      nominalFlowRateM3PerHour: 45,
      dischargePressureBar: 2.5,
      nominalPressureBar: 3.0,
      staticElevationHeadM: 15,
      pipeLengthM: 100,
      pipeInternalDiameterMm: 100,
      hazenWilliamsC: Number.NaN,
      electricalInputKw: 5,
    })
    expect(pump.faultDetected).not.toBe('none')
  })

  it('hardens HACCP cold-chain, frost inversion 15m check, gypsum/lime NV + Al toxicity, EASA Remote ID, and ISOXML (#73-#78)', () => {
    const chilledFreeze = evaluateColdChainReefer({
      product: 'raw_milk',
      tempSamplesC: [3.2, -1.5, 3.0],
      sampleIntervalMinutes: 10,
    })
    expect(chilledFreeze.quarantineRequired).toBe(true)

    const frost = evaluateOrchardFrostPlan({
      crop: 'apple',
      hectares: 4,
      accumulatedChillHoursBelow7C: 1100,
      bloomStage: 'full_bloom',
      forecastMinTempC: -5.5,
      inversionTempAt15mC: -2.2,
      frostDurationHours: 4,
      overheadSprinklerAvailable: false,
    })
    expect(frost.recommendedMethod).not.toBe('drone_inversion_mixing')

    const limeClay = evaluateGypsumLime({
      soilTexture: 'clay',
      subsoilPh: 4.8,
      exchangeableSodiumPct: 18,
      caToMgRatio: 5.0,
      cecMeqPer100g: 20,
    })
    const limeSand = evaluateGypsumLime({
      soilTexture: 'sand',
      subsoilPh: 4.8,
      exchangeableSodiumPct: 2,
      caToMgRatio: 5.0,
      cecMeqPer100g: 8,
    })
    expect(limeClay.aluminumToxicityRisk).toBe(true)
    expect(limeClay.sodicityDispersionRisk).toBe(true)
    expect(limeClay.recommendedDoseKgPerHa).toBeGreaterThan(limeSand.recommendedDoseKgPerHa)

    // EASA's own example: the check character covers the 12 base characters and the 3 private ones.
    expect(computeEasaLuhnMod36CheckChar('87astrdge12kxyz')).toBe('8')
    expect(verifyEasaOperatorIdChecksum('FIN87astrdge12k8-xyz')).toBe(true)
    expect(verifyEasaOperatorIdChecksum('FIN87astrdge12k8-xya')).toBe(false)
    // The public part alone cannot be checked.
    expect(verifyEasaOperatorIdChecksum('FIN87astrdge12k8')).toBe(false)
    const frame = (operatorRegistrationId: string) => evaluateEasaRemoteId({
      operatorRegistrationId,
      uasSerialNumber: '1234F67890ABCDEF1234',
      latitude: 48.62,
      longitude: 12.18,
      altitudeAglM: 40,
      groundSpeedMs: 5,
      takeoffLatitude: 48.62,
      takeoffLongitude: 12.18,
      emergencyStatus: 'none',
    })
    const issued = frame('fin87astrdge12k8-XYZ')
    expect(issued.compliant).toBe(true)
    expect(issued.checksumVerified).toBe(true)
    // The private characters never reach the broadcast.
    expect(issued.broadcastFrame.operatorId).toBe('FIN87astrdge12k8')
    const publicOnly = frame('FIN87astrdge12k8')
    expect(publicOnly.compliant).toBe(true)
    expect(publicOnly.checksumVerified).toBe(false)
    const pinLeak = evaluateEasaRemoteId({
      operatorRegistrationId: 'FIN87astrdge12k8-999',
      uasSerialNumber: '1234F67890ABCDEF1234',
      latitude: 48.62,
      longitude: 12.18,
      altitudeAglM: 40,
      groundSpeedMs: 5,
      takeoffLatitude: 48.62,
      takeoffLongitude: 12.18,
      emergencyStatus: 'none',
    })
    expect(pinLeak.compliant).toBe(false)

    const fieldPoly: [number, number][] = [[12.100, 48.600], [12.1048, 48.600], [12.1048, 48.6032], [12.100, 48.6032]]
    const fieldHa = computeGeodesicHectares(fieldPoly)
    const iso = generateSignedIsoxmlBundle({
      farmId: 1,
      farmName: 'Gut Hof',
      fieldId: 10,
      fieldName: 'Schlag\u0007Nord',
      crop: 'Winter wheat',
      productKind: 'nitrogen_fertiliser',
      productName: 'Urea',
      nitrogenFraction: 0.46,
      seasonNitrogenAppliedKgHa: 30,
      nitrogenRequirementKgHa: 180,
      fieldBoundary: fieldPoly,
      fieldHectares: fieldHa,
      zones: [{
        zoneId: 'Z1',
        ratePerHa: 80,
        unit: 'kg_n_ha',
        waterwayDistanceM: 25,
        polygon: fieldPoly,
        areaHa: fieldHa,
      }],
    })
    expect('taskDataXml' in iso).toBe(true)
    if ('taskDataXml' in iso) {
      expect(iso.taskDataXml).toContain('<TZN A="0"')
      expect(iso.taskDataXml).toContain('H="0"')
      expect(iso.taskDataXml).toMatch(/<PFD[^>]+D="\d+"/)
      expect(iso.taskDataXml).not.toContain('\u0007')
    }
  })

  it('fixes biogas DM basis, silo CO2 fog lock, aquaculture NH3-N ratio, TAMG 3x reserve factor, transport cold/horse cap, AwSV, BienSchV, EUDR, and soil TDR (#79-#93)', () => {
    const biogasLowDm = evaluateSilageAndBiogas({
      substrate: 'maize_silage',
      clampWidthM: 10,
      clampHeightM: 3,
      clampLengthM: 30,
      freshMassTonnes: 500,
      dryMatterPct: 28,
      dailyFeedOutTonnes: 8,
      season: 'winter',
    })
    const biogasHighDm = evaluateSilageAndBiogas({
      substrate: 'maize_silage',
      clampWidthM: 10,
      clampHeightM: 3,
      clampLengthM: 30,
      freshMassTonnes: 500,
      dryMatterPct: 38,
      dailyFeedOutTonnes: 8,
      season: 'winter',
    })
    expect(biogasHighDm.estimatedMethaneNm3).toBeGreaterThan(biogasLowDm.estimatedMethaneNm3)

    const siloFog = evaluateSiloCo2Aeration({
      siloId: 'Silo 2',
      headspaceCo2Ppm: 1400,
      grainTempC: 24,
      grainMoisturePct: 16.5,
      ambientTempC: 12,
      ambientRelativeHumidityPct: 95,
    })
    expect(siloFog.rewettingRisk).toBe(true)
    expect(siloFog.aerationFanAction).toBe('hold_condensation_risk')

    const trout = evaluateAquaculturePond({
      pondName: 'Teich 1',
      species: 'trout',
      waterTempC: 16,
      waterPh: 8.4,
      dissolvedOxygenMgL: 8.5,
      totalAmmoniaTanMgL: 0.25,
    })
    expect(trout.unionizedNh3MgL).toBeGreaterThan(0.02)
    expect(trout.emergencyAeratorRequired).toBe(true)

    const freq = computeHalfYearTherapyFrequency([
      {
        id: 't1',
        farmId: 1,
        herdId: 10,
        herdName: 'Dairy East',
        productName: 'Excenel',
        activeSubstance: 'ceftiofur',
        isAntibiotic: true,
        treatedHeadCount: 5,
        totalHerdHeadCount: 50,
        treatmentDays: 3,
        administeredAt: '2026-06-01T08:00:00Z',
        milkWithdrawalDays: 0,
        milkClearedAt: '2026-06-01T08:00:00Z',
        meatWithdrawalDays: 8,
        meatClearedAt: '2026-06-09T08:00:00Z',
        vetPrescriptionRef: 'AuA-2026-0601',
      },
      {
        id: 't2',
        farmId: 1,
        herdId: 10,
        herdName: 'Dairy East',
        productName: 'Amox',
        activeSubstance: 'amoxicillin',
        isAntibiotic: true,
        treatedHeadCount: 5,
        totalHerdHeadCount: 50,
        treatmentDays: 3,
        administeredAt: '2026-06-15T08:00:00Z',
        milkWithdrawalDays: 0,
        milkClearedAt: '2026-06-15T08:00:00Z',
        meatWithdrawalDays: 8,
        meatClearedAt: '2026-06-23T08:00:00Z',
        vetPrescriptionRef: 'AuA-2026-0615',
      },
    ], Date.parse('2026-07-01T00:00:00Z'))
    expect(freq).toBeCloseTo(1.2, 2)

    const coldHorse = evaluateLivestockTransport({
      species: 'horses',
      headCount: 4,
      averageLiveweightKg: 550,
      trailerFloorAreaM2: 12,
      ambientTempC: -7,
      plannedJourneyHours: 10,
      type2VentilatedVehicle: true,
      fitToTravelVetChecked: true,
    })
    expect(coldHorse.cleared).toBe(false)

    const awsvTierB = evaluateFuelTankAwsv({
      tankId: 'Hof Diesel',
      dieselVolumeLiters: 5000,
      doubleWalledWithLeakDetector: true,
      retentionBundVolumeLiters: 5000,
      waterProtectionZone: 'none',
      installation: 'above_ground',
      monthsSinceExpertInspection: 12,
      adBlueStorageTempC: 10,
    })
    expect(awsvTierB.hazardTier).toBe('B')
    expect(awsvTierB.inspectionIntervalMonths).toBe(0)

    const beeB3 = evaluateBeeProtectionB1B4({
      parcelName: 'Raps 1',
      productBeeClass: 'B3',
      cropFlowering: true,
      floweringWeedsPresent: false,
      aphidHoneydewPresent: false,
      applicationHourLocal24: 13,
      sunsetHourLocal24: 20.5,
      isAfterEveningBeeFlight: false,
      tankMixContainsPyrethroid: false,
      tankMixContainsAzoleFungicide: false,
    })
    expect(beeB3.applicationPermitted).toBe(false)

    const eudrUnclosed = buildEudrAndCarbonDds({
      farmName: 'Hof Nord',
      parcels: [{
        parcelId: 'P1',
        commodity: 'soy',
        areaHectares: 12,
        centroidLat: 48.6,
        centroidLon: 12.1,
        landUsePriorTo2020Dec31: 'cropland',
        noTillAdopted: true,
        coverCropAdopted: true,
        strawRetained: true,
        polygonCoordinates: [[12.098, 48.5982], [12.102, 48.5982], [12.102, 48.6018], [12.098, 48.6018]],
      }],
    })
    expect(eudrUnclosed.deforestationFreeVerified).toBe(false)
    const eudrClosed = buildEudrAndCarbonDds({
      farmName: 'Hof Nord',
      parcels: [{
        parcelId: 'P1',
        commodity: 'soy',
        areaHectares: 12,
        centroidLat: 48.6,
        centroidLon: 12.1,
        landUsePriorTo2020Dec31: 'cropland',
        noTillAdopted: true,
        coverCropAdopted: true,
        strawRetained: true,
        polygonCoordinates: [[12.098, 48.5982], [12.102, 48.5982], [12.102, 48.6018], [12.098, 48.6018], [12.098, 48.5982]],
      }],
    })
    expect(eudrClosed.deforestationFreeVerified).toBe(true)

    const tdrShort = evaluateSoilSensorCalibration({
      probeId: 'TDR-1',
      texture: 'loam',
      dielectricPermittivity: 95,
      bulkEcDsM: 0.4,
      soilTempC: 12,
      consecutiveIdenticalReadings: 1,
    })
    expect(tdrShort.probeHealth).toBe('shorted_or_uncalibrated')
  })

  it('hardens SDK generator, iCal 75-octet folding, OpenAPI string-ID paths, KML multi-placemark, and email CRLF/scheme (#120, #137, #138, #140, #141)', async () => {
    const sdk = generateTypeScriptSdkSource('https://openfarm.ing')
    expect(sdk).toContain('"https://openfarm.ing"')
    const safeFallback = generateTypeScriptSdkSource("javascript:alert('x')")
    expect(safeFallback).toContain('"https://openfarm.ing"')
    expect(safeFallback).not.toContain('javascript:')

    const ics = buildHoldingCalendarIcs('Hof Nord', [{
      uid: 'evt;bad\r\nid',
      summary: 'A very long field operation summary line that definitely exceeds seventy five UTF-8 octets to verify RFC 5545 line folding',
      startsAt: '2026-07-01T08:00:00Z',
      endsAt: '2026-07-01T07:00:00Z',
    }])
    for (const line of ics.split('\r\n'))
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75)
    expect(ics).toContain('UID:evt-bad-id@openfarm.ing')
    expect(ics).toContain('DTEND:20260701T080100Z')

    const spec = buildOpenApi31Spec('https://openfarm.ing') as { paths: Record<string, any> }
    const grantParam = spec.paths['/api/team/grants/{id}/revoke']?.post?.parameters?.find((p: any) => p.name === 'id')
    expect(grantParam?.schema?.type).toBe('string')

    const kml = `<?xml version="1.0"?><kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><!-- ignored --><kml:Document>
      <kml:Placemark><kml:name>Schlag &amp; Nord</kml:name><kml:Polygon><kml:outerBoundaryIs><kml:LinearRing><kml:coordinates>12.10,48.60 12.11,48.60 12.11,48.61 12.10,48.61 12.10,48.60</kml:coordinates></kml:LinearRing></kml:outerBoundaryIs></kml:Polygon></kml:Placemark>
      <kml:Placemark><kml:name>Schlag Sued</kml:name><kml:Polygon><kml:outerBoundaryIs><kml:LinearRing><kml:coordinates>12.20,48.60 12.21,48.60 12.21,48.61 12.20,48.61 12.20,48.60</kml:coordinates></kml:LinearRing></kml:outerBoundaryIs></kml:Polygon></kml:Placemark>
    </kml:Document></kml:kml>`
    const parsed = parseParcelBoundary(kml)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.parcels.length).toBe(2)
      expect(parsed.parcels[0]!.name).toBe('Schlag & Nord')
      expect(parsed.parcels[1]!.name).toBe('Schlag Sued')
    }

    const email = await composeWeeklyHoldingDigest({
      recipientName: 'Farmer',
      farmName: 'Hof\r\nBcc:evil@example.com',
      locale: 'en',
      week: '2026-07-06',
      flightsCompleted: 3,
      openDetections: 1,
      securityMode: 'working_day',
      openSecurityIncidents: 0,
      expiryWarnings: [],
      waitingPeriods: [],
      dashboardUrl: 'javascript:alert(1)',
      accountUrl: 'javascript:alert(2)',
      unsubscribeUrl: 'javascript:alert(3)',
    })
    expect(email.subject).not.toMatch(/[\r\n]/)
    expect(email.html).not.toContain('javascript:')
  })

  it('verifies frontend WCAG, i18n, and discovery fixes (#143, #153, #167, #168, #179)', () => {
    const root = process.cwd()
    const de = JSON.parse(readFileSync(join(root, 'resources/translations/de.json'), 'utf8'))
    const nl = JSON.parse(readFileSync(join(root, 'resources/translations/nl.json'), 'utf8'))
    expect(de.nav.breadcrumb).toBe('Navigationspfad')
    expect(de.errors.browseCapabilities).toBe('Leistungen ansehen')
    expect(de.subscribe.invalidError).toContain('gültige')
    expect(nl.auth.twoFactorRequired).toContain('6-cijferige')
    expect(nl.capabilities.errField).toContain('uw bedrijf')

    const herdingPartial = readFileSync(join(root, 'resources/partials/herding-playground.stx'), 'utf8')
    expect(herdingPartial).not.toContain('inputmode="numeric" name="slope"')
    const agroView = readFileSync(join(root, 'resources/views/playground/agronomy.stx'), 'utf8')
    expect(agroView).toContain('imagesrcset="/images/photos/orchard-frost-dawn-720.webp 720w, /images/photos/orchard-frost-dawn-1080.webp 1080w, /images/photos/orchard-frost-dawn.webp 1344w"')
  })
})
