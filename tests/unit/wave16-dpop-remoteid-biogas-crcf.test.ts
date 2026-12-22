import { Buffer } from 'node:buffer'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import { evaluateBiogasFermenter } from '../../app/Support/agronomy/biogas-fermenter'
import { evaluateCrcfMrv } from '../../app/Support/agronomy/crcf-mrv'
import { evaluateCtfTramline } from '../../app/Support/agronomy/ctf-tramline'
import { evaluateFarmVending } from '../../app/Support/agronomy/farm-vending'
import { evaluatePlasticsRecycling } from '../../app/Support/agronomy/plastics-recycling'
import { evaluateWoodchipBiomass } from '../../app/Support/agronomy/woodchip-biomass'
import { evaluateLoRaWanBudget } from '../../app/Support/fleet/lorawan-budget'
import { evaluateEasaRemoteId } from '../../app/Support/fleet/remote-id'
import { evaluateRtkGnss } from '../../app/Support/fleet/rtk-gnss'
import { evaluateSmallRuminant } from '../../app/Support/herding/small-ruminant'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { buildIslandBloomRevocationSnapshot, checkIslandBloomRevoked, verifyHoldingDpopProof } from '../../app/Support/security/dpop-bloom'
import { computeAssetSri, sanitizeTelemetryString, snapshotCriticalConfigFim } from '../../app/Support/security/log-fim-guard'

describe('Wave 16 DPoP, Bloom Revocation, FIM, Remote ID, LoRaWAN, RTK, Biogas, CRCF & Dashboards', () => {
  it('verifies RFC 9449 Ed25519 DPoP proofs with jti replay protection, Bloom revocation filters, log firewall & FIM', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const pubJwk = publicKey.export({ format: 'jwk' }) as { kty: string, crv: string, x: string }
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const nowSec = Math.floor(Date.now() / 1000)
    const token = 'of_sender_constrained_tok'
    const header = Buffer.from(JSON.stringify({ typ: 'dpop+jwt', alg: 'EdDSA', jwk: { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x } })).toString('base64url')
    const payload = Buffer.from(JSON.stringify({
      jti: `jti-w16-${nowSec}-${Math.random()}`,
      htm: 'POST',
      htu: 'https://openfarm.ing/api/emergency/halt',
      iat: nowSec,
      ath: createHash('sha256').update(token, 'utf8').digest('base64url'),
    })).toString('base64url')
    const sig = sign(null, Buffer.from(`${header}.${payload}`, 'utf8'), privPem).toString('base64url')
    const jwt = `${header}.${payload}.${sig}`

    const ok = verifyHoldingDpopProof({
      proofJwt: jwt,
      expectedHtm: 'POST',
      expectedHtu: 'https://openfarm.ing/api/emergency/halt',
      accessToken: token,
      nowSec,
    })
    expect(ok.valid).toBe(true)

    const replay = verifyHoldingDpopProof({
      proofJwt: jwt,
      expectedHtm: 'POST',
      expectedHtu: 'https://openfarm.ing/api/emergency/halt',
      accessToken: token,
      nowSec,
    })
    expect(replay.valid).toBe(false)
    expect(replay.reason).toBe('dpop_jti_replay')

    const bloom = buildIslandBloomRevocationSnapshot(['key-revoked-1', 'dock-lost-2'])
    expect(checkIslandBloomRevoked('key-revoked-1', bloom.filterBase64)).toBe(true)
    expect(checkIslandBloomRevoked('dock-clean-99', bloom.filterBase64)).toBe(false)

    expect(sanitizeTelemetryString('\x1b[31mhi\u202E\r\nforged')).toBe('hi forged')
    expect(computeAssetSri('hello', 'sha384')).toStartWith('sha384-')

    const fim = snapshotCriticalConfigFim()
    expect(fim.fileCount).toBeGreaterThanOrEqual(5)
    expect(fim.missingFiles.length).toBe(0)
    expect(fim.baselineDigestSha256.length).toBe(64)
  })

  it('validates EASA Remote ID frames, LoRaWAN EU868 1% duty cycle, and RTK-GNSS auto-steer precision lockout', () => {
    const rid = evaluateEasaRemoteId({
      operatorRegistrationId: 'DEU87awd3op2k1vq',
      uasSerialNumber: '1581F5FHD234A0012345',
      latitude: 48.621,
      longitude: 12.184,
      altitudeAglM: 40,
      groundSpeedMs: 9,
      takeoffLatitude: 48.62,
      takeoffLongitude: 12.183,
      emergencyStatus: 'none',
    })
    expect(rid.compliant).toBe(true)

    const loraBreach = evaluateLoRaWanBudget({
      spreadingFactor: 12,
      payloadBytes: 50,
      uplinksPerHour: 30,
      distanceKm: 4,
      txPowerDbm: 14,
      batteryCapacityMah: 3600,
    })
    expect(loraBreach.etsiDutyCycleCompliant).toBe(false)
    // A 20 mAh cell lasts a fifth as long as a 100 mAh one, not the same.
    const cell = (batteryCapacityMah: number) => evaluateLoRaWanBudget({ spreadingFactor: 7, payloadBytes: 12, uplinksPerHour: 1, txPowerDbm: 14, distanceKm: 1, batteryCapacityMah }).estimatedBatteryYears
    expect(cell(20)).toBeLessThan(cell(100))
    expect(cell(20)).toBeCloseTo(cell(100) / 5, 1)

    const rtkDrop = evaluateRtkGnss({
      fixMode: 'rtk_float',
      satellitesUsed: 11,
      pdop: 2.1,
      baselineDistanceKm: 6,
      correctionAgeSeconds: 2,
      operationType: 'precision_hoe_or_seed',
    })
    expect(rtkDrop.autoSteerCleared).toBe(false)
    expect(rtkDrop.status).toBe('lockout_manual_control')
  })

  it('evaluates CTF tramlines, small-ruminant FAMACHA, biogas FOS/TAC, wood-chip biomass, Regiomat vending, plastics, CRCF, dashboards & SDK', () => {
    const ctf = evaluateCtfTramline({
      baseModuleWidthM: 9,
      combineHeaderWidthM: 9,
      seedDrillWidthM: 9,
      sprayerBoomWidthM: 27,
      tireTrackWidthM: 0.6,
      arableHectares: 200,
    })
    expect(ctf.aligned).toBe(true)
    expect(ctf.untrackedSoilPct).toBeGreaterThan(80)

    const sheep = evaluateSmallRuminant({
      species: 'sheep',
      eweOrDoeCount: 60,
      lambingPenAreaM2: 70,
      newbornAirTempC: 1,
      newbornWindMs: 6,
      highestFamachaScore: 4,
      wetPastureDays14d: 12,
      fleeceLengthCm: 7,
      forecastMaxTempC: 26,
    })
    expect(sheep.compliant).toBe(false)
    expect(sheep.lambHypothermiaRisk).toBe('critical')
    expect(sheep.targetedDewormingRequired).toBe(true)
    expect(sheep.shearingDueBeforeHeat).toBe(true)

    const biogas = evaluateBiogasFermenter({
      regime: 'mesophilic',
      digesterTempC: 40,
      fosMgPerL: 6500,
      tacMgPerL: 9500,
      rawBiogasH2sPpm: 900,
      cleanedBiogasH2sPpm: 260,
      methanePct: 52,
      gasholderFillPct: 95,
    })
    expect(biogas.biologyStatus).toBe('acidosis_crash_risk')
    expect(biogas.chpDesulfurizationSafe).toBe(false)
    expect(biogas.flareTriggerRecommended).toBe(true)

    const chips = evaluateWoodchipBiomass({
      speciesGroup: 'beech_oak_hardwood',
      moisturePct: 22,
      ashPct: 0.9,
      bulkVolumeSrm: 100,
      pileCoreTempC: 72,
      heatingOilEurPerLiter: 1.05,
    })
    expect(chips.iso17225Grade).toBe('A1')
    expect(chips.selfHeatingFireRisk).toBe('spontaneous_combustion_risk')

    const vending = evaluateFarmVending({
      chillerTempC: 8.5,
      slots: [
        { sku: 'raw_milk', category: 'raw_milk_dairy', stockRemaining: 2, restockThreshold: 5, ageGateEnabled: false },
        { sku: 'farm_cider', category: 'alcohol_wine_cider', stockRemaining: 10, restockThreshold: 3, ageGateEnabled: false },
      ],
      expectedCashEur: 200,
      countedCashEur: 180,
    })
    expect(vending.chillerColdLockTriggered).toBe(true)
    expect(vending.juschgAgeGateCompliant).toBe(false)
    expect(vending.status).toBe('locked_safety_or_legal')

    const plastics = evaluatePlasticsRecycling({
      silageFilmKg: 200,
      baleNetWrapKg: 40,
      mulchFilmKg: 80,
      mulchCertifiedEn17033: false,
      filmFieldExposureMonths: 12,
      broomCleanSorted: true,
    })
    expect(plastics.microplasticSheddingRisk).toBe('high')
    expect(plastics.erdeCollectionEligible).toBe(true)

    const crcf = evaluateCrcfMrv({
      practiceType: 'soil_carbon_farming',
      grossRemovedTonnesCo2e: 200,
      baselineVerifiedByLabOrModel: true,
      additionalityProven: true,
      monitoringCommitmentYears: 7,
      coBenefitBiodiversityPositive: true,
      tillageReversalEventDetected: false,
    })
    expect(crcf.qualityCriteriaPassed).toBe(true)
    expect(crcf.netIssuableTonnesCo2e).toBe(160)

    const fleetView = readFileSync(join(process.cwd(), 'resources/views/dashboard/fleet.stx'), 'utf8')
    expect(fleetView).toContain('DIN SPEC 91434 Agri-PV')
    expect(fleetView).toContain('{t:fleetConsole.rtkTitle}')

    const susView = readFileSync(join(process.cwd(), 'resources/views/dashboard/sustainability.stx'), 'utf8')
    expect(susView).toContain('{t:sustainabilityConsole.carbonTitle}')
    expect(susView).toContain('{t:sustainabilityConsole.ghgIntensity}')

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('/api/fleet/remote-id')
    expect(sdk).toContain('/api/agronomy/crcf-mrv')
    expect(sdk).toContain('/api/security/dpop-verify')
  })
})
