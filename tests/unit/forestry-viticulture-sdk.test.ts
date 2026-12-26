import { Buffer } from 'node:buffer'
import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'bun:test'
import { StripTrialAction } from '../../app/Actions/Agronomy/CropPlanningActions'
import { FertigationAction } from '../../app/Actions/Agronomy/NutrientActions'
import { SoilErosionAction } from '../../app/Actions/Agronomy/SoilActions'
import { ForestryWildfireAction, ViticultureAction } from '../../app/Actions/Agronomy/SpecialtyCropActions'
import { TypeScriptSdkAction } from '../../app/Actions/Integrations/TypeScriptSdkAction'
import { NoiseBudgetAction } from '../../app/Actions/Fleet/DeviceComplianceActions'
import { AquaculturePondAction, LivestockTransportAction } from '../../app/Actions/Herding/LivestockWelfareActions'
import { CanaryListAction, CanaryMintAction } from '../../app/Actions/Security/AccessControlActions'
import { MtlsVerifyAction } from '../../app/Actions/Security/EdgeDeviceActions'
import { evaluateFertigationMix } from '../../app/Support/agronomy/fertigation'
import { evaluateForestryAndWildfire } from '../../app/Support/agronomy/forestry-wildfire'
import { evaluateSoilErosion } from '../../app/Support/agronomy/soil-erosion'
import { analyzeStripTrial } from '../../app/Support/agronomy/strip-trial'
import { evaluateViticultureStatus } from '../../app/Support/agronomy/viticulture'
import { evaluateDroneNoiseBudget } from '../../app/Support/fleet/noise-budget'
import { evaluateAquaculturePond } from '../../app/Support/herding/aquaculture-pond'
import { evaluateLivestockTransport } from '../../app/Support/herding/livestock-transport'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { mintHoldingCanaryToken, verifyDockMtlsPin } from '../../app/Support/security/canary-mtls'
import { enrollEdgeDevice, issueEdgeBootstrapToken } from '../../app/Support/security/edge-enrollment'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { resolveApiKeyAccess } from '../../app/Support/session'

function makeMockRequest(opts: {
  headers?: Record<string, string>
  query?: Record<string, string | number>
  jsonBody?: Record<string, unknown>
} = {}): any {
  const headers = new Headers(opts.headers ?? {})
  const q = opts.query ?? {}
  return {
    headers,
    url: 'https://openfarm.ing/api/test',
    jsonBody: opts.jsonBody ?? {},
    get: (key: string) => q[key],
  }
}

describe('Erosion, Transport, Noise, Forestry, Viticulture, Aquaculture, Fertigation & Strip Trials', () => {
  it('enforces ABAG/GAEC 5 erosion blocks, EU 1/2005 livestock transport bans, and TA Lärm quiet-hour noise limits', () => {
    const erosion = evaluateSoilErosion({
      fieldName: 'Steep Slope',
      slopePercent: 12,
      slopeLengthM: 180,
      tillageMode: 'moldboard_plow',
      monthNumber: 1,
    })
    expect(erosion.kwasserClass).toBe('KWasser2_high')
    expect(erosion.gaec5PlowingPermitted).toBe(false)

    // The class belongs to the field: the tillage being weighed does not change it.
    const site = { fieldName: 'Hang', slopePercent: 6, slopeLengthM: 120, rainfallErosivityR: 80, soilErodibilityK: 0.4 }
    expect(evaluateSoilErosion({ ...site, tillageMode: 'no_till_direct' }).kwasserClass)
      .toBe(evaluateSoilErosion({ ...site, tillageMode: 'moldboard_plow' }).kwasserClass)
    // KWasser1 ploughing is barred to 15 February, not through all of February.
    const k1 = { fieldName: 'K1', slopePercent: 5, slopeLengthM: 100, designatedErosionClass: 'KWasser1' as const, tillageMode: 'moldboard_plow' as const }
    expect(evaluateSoilErosion({ ...k1, monthNumber: 2, dayOfMonth: 10 }).gaec5PlowingPermitted).toBe(false)
    expect(evaluateSoilErosion({ ...k1, monthNumber: 2, dayOfMonth: 20 }).gaec5PlowingPermitted).toBe(true)
    expect(evaluateSoilErosion({ ...k1, monthNumber: 2 }).blocks[0]).toContain('give the day')
    expect(evaluateSoilErosion({ ...k1, monthNumber: 1, contourFarming: true }).gaec5PlowingPermitted).toBe(true)
    // KWasser2 outside the winter: ploughing only with immediate sowing, never before a wide-row crop.
    const k2 = { ...k1, designatedErosionClass: 'KWasser2' as const, monthNumber: 5 }
    expect(evaluateSoilErosion(k2).gaec5PlowingPermitted).toBe(false)
    expect(evaluateSoilErosion({ ...k2, immediateSowing: true, wideRowCrop: false }).gaec5PlowingPermitted).toBe(true)
    expect(evaluateSoilErosion({ ...k2, immediateSowing: true, wideRowCrop: true }).gaec5PlowingPermitted).toBe(false)
    expect(evaluateSoilErosion(k2).kwasserClassSource).toBe('designated')

    const transport = evaluateLivestockTransport({
      species: 'cattle',
      headCount: 20,
      averageLiveweightKg: 600,
      trailerFloorAreaM2: 24, // < 32 m^2
      plannedJourneyHours: 10,
      ambientTempC: 33,
      type2VentilatedVehicle: false,
    })
    expect(transport.cleared).toBe(false)
    expect(transport.blocks.length).toBeGreaterThanOrEqual(3)

    const nightNoise = evaluateDroneNoiseBudget({
      aircraftSourceLwaDb: 88,
      distanceToNearestDwellingM: 35,
      localHour24: 23,
      villageZone: 'pure_residential',
    })
    expect(nightNoise.isNightQuietHours).toBe(true)
    expect(nightNoise.permitted).toBe(false)
    expect(nightNoise.minCompliantStandoffM).toBeGreaterThan(35)
  })

  it('evaluates forestry WBI/bark-beetle, viticulture Oechsle/Peronospora, aquaculture DO/NH3, fertigation Tank A/B, and strip-trial t-test', () => {
    const forest = evaluateForestryAndWildfire({
      parcelName: 'Spruce Ridge',
      hectares: 20,
      dominantSpecies: 'spruce',
      airTempMaxC: 31,
      relativeHumidityPct: 30,
      daysSinceRain: 14,
      accumulatedThermalSumAbove8C: 210,
    })
    expect(forest.wildfireIndexWbi1To5).toBeGreaterThanOrEqual(4)
    expect(forest.hotMachineryPermitted).toBe(false)
    expect(forest.barkBeetleSwarmingRisk).toBe('swarming_active_scout_now')

    const wine = evaluateViticultureStatus({
      vineyardName: 'Mosel Steep',
      grapeVariety: 'Riesling',
      mustWeightOechsle: 90,
      titratableAcidityGL: 8.0,
      rainfall24hMm: 14,
      nightMinTempC: 13,
      leafWetnessHours: 12,
    })
    expect(wine.praedikatTier).toBe('spaetlese')
    expect(wine.peronosporaRisk).toBe('high_infection_window')

    const pond = evaluateAquaculturePond({
      pondName: 'Trout Spring 2',
      species: 'trout',
      waterTempC: 22,
      dissolvedOxygenMgL: 5.2,
      waterPh: 8.6,
      totalAmmoniaTanMgL: 0.6,
    })
    expect(pond.status).toBe('emergency_aerate_now')
    expect(pond.emergencyAeratorRequired).toBe(true)
    expect(pond.unionizedNh3MgL).toBeGreaterThan(0.05)

    const fert = evaluateFertigationMix({
      targetEcMsCm: 2.4,
      sourceWaterEcMsCm: 0.4,
      dripLinePh: 7.0,
      singleStockTankMode: true,
      salts: ['calcium_nitrate', 'mkp_phosphate', 'magnesium_sulfate'],
    })
    expect(fert.safeToInject).toBe(false)
    expect(fert.tankAAssignment).toContain('calcium_nitrate')
    expect(fert.tankBAssignment).toContain('mkp_phosphate')

    const trial = analyzeStripTrial({
      trialName: 'Drone Spot-N Trial',
      cropPriceEurPerDt: 22,
      extraTreatmentCostEurHa: 30,
      pairs: [
        { stripLabel: 'S1', controlYieldDtHa: 78, treatmentYieldDtHa: 83 },
        { stripLabel: 'S2', controlYieldDtHa: 75, treatmentYieldDtHa: 80.5 },
        { stripLabel: 'S3', controlYieldDtHa: 81, treatmentYieldDtHa: 85.5 },
        { stripLabel: 'S4', controlYieldDtHa: 77, treatmentYieldDtHa: 82 },
      ],
    })
    expect(trial.statisticallySignificantP05).toBe(true)
    expect(trial.netRoiEurHa).toBeGreaterThan(50)
  })

  it('trips canary tokens in resolveApiKeyAccess, verifies mTLS pins, generates TypeScript SDK, and serves E2E handlers', async () => {
    const minted = mintHoldingCanaryToken(1201, 'SQLite backup decoy')
    const res = resolveApiKeyAccess(
      { headers: new Headers({ 'Authorization': `Bearer ${minted.plaintext}`, 'x-forwarded-for': '198.51.100.77' }) },
      'security:read',
    )
    expect(res.valid).toBe(false)
    expect(res.status).toBe(401)
    const audit = listHoldingAudit(1201, 5)
    expect(audit.some(e => e.action === 'security.canary_token_tripped')).toBe(true)

    const pin = 'cd'.repeat(32)
    expect(verifyDockMtlsPin({ presentedSha256: pin, pinnedSha256List: [pin] })).toMatchObject({ valid: true, notAssessed: [expect.stringContaining('certNotAfterIso')] })
    expect(verifyDockMtlsPin({ presentedSha256: pin, pinnedSha256List: [pin], certNotAfterIso: '2099-01-01T00:00:00Z' }).notAssessed).toEqual([])
    expect(verifyDockMtlsPin({ presentedSha256: 'ff'.repeat(32), pinnedSha256List: [pin] }).valid).toBe(false)

    const sdk = generateTypeScriptSdkSource()
    expect(sdk).toContain('export class OpenFarmClient')
    expect(sdk).toContain('"/api/sdk/typescript"')

    expect((await SoilErosionAction.handle(makeMockRequest({ jsonBody: { slopePercent: 6 } }))).status).toBe(422)
    expect((await SoilErosionAction.handle(makeMockRequest({ jsonBody: { slopePercent: 6, slopeLengthM: 90, tillageMode: 'mulch_till' } }))).status).toBe(200)
    expect((await ForestryWildfireAction.handle(makeMockRequest({ jsonBody: { hectares: 12 } }))).status).toBe(422)
    const stand = { hectares: 12, dominantSpecies: 'pine', airTempMaxC: 24, relativeHumidityPct: 45, daysSinceRain: 6 }
    const forest = await (await ForestryWildfireAction.handle(makeMockRequest({ jsonBody: stand }))).json() as any
    // Without the stand's own volume there is no timber figure, rather than a typical one.
    expect(forest.data.totalTimberVolumeFm).toBeNull()
    expect(forest.data.estimatedTimberValueEur).toBeNull()
    const valued = await (await ForestryWildfireAction.handle(makeMockRequest({ jsonBody: { ...stand, standingVolumeFmPerHa: 30, timberPriceEurPerFm: 80 } }))).json() as any
    expect(valued.data.totalTimberVolumeFm).toBe(360)
    expect(valued.data.estimatedTimberValueEur).toBe(28_800)
    expect((await ViticultureAction.handle(makeMockRequest({ jsonBody: { mustWeightOechsle: 82 } }))).status).toBe(422)
    expect((await StripTrialAction.handle(makeMockRequest({ jsonBody: {} }))).status).toBe(422)
    expect((await FertigationAction.handle(makeMockRequest({ jsonBody: { salts: ['calcium_nitrate'] } }))).status).toBe(422)
    expect((await LivestockTransportAction.handle(makeMockRequest({ jsonBody: { headCount: 8, trailerFloorAreaM2: 20 } }))).status).toBe(422)
    expect((await AquaculturePondAction.handle(makeMockRequest({ jsonBody: { species: 'carp' } }))).status).toBe(422)
    expect((await NoiseBudgetAction.handle(makeMockRequest({ jsonBody: { distanceToNearestDwellingM: 150 } }))).status).toBe(422)

    const sdkRes = await TypeScriptSdkAction.handle(makeMockRequest())
    expect(sdkRes.status).toBe(200)
    const etag = sdkRes.headers.get('etag') ?? ''
    expect((await TypeScriptSdkAction.handle(makeMockRequest({ headers: { 'if-none-match': etag } }))).status).toBe(304)

    const key = createFarmApiKey({ farmId: 1209, userId: 1, label: 'Key', scopes: ['security:read', 'security:write'] })
    const headers = { Authorization: `Bearer ${key.plaintext}` }
    const mtlsKp = generateKeyPairSync('ed25519')
    const mtlsPub = mtlsKp.publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const boot = issueEdgeBootstrapToken({ farmId: 1209, deviceClass: 'dock_v2', label: 'Dock' })
    const deviceId = `dock-w12-${Date.now()}`
    const sig = sign(null, Buffer.from(`openfarming-edge-enroll:v1:${boot.token}:${deviceId}`, 'utf8'), mtlsKp.privateKey).toString('base64url')
    const enrolled = enrollEdgeDevice({ bootstrapToken: boot.token, deviceId, publicKeyPem: mtlsPub, challengeSignatureBase64Url: sig })
    expect(enrolled.ok).toBe(true)
    const enrolledPin = enrolled.ok ? enrolled.device.fingerprintSha256 : ''
    expect((await MtlsVerifyAction.handle(makeMockRequest({ headers, jsonBody: { presentedSha256: enrolledPin } }))).status).toBe(200)
    const badMtls = await MtlsVerifyAction.handle(makeMockRequest({ headers, jsonBody: { presentedSha256: '00'.repeat(32) } }))
    expect(badMtls.status).toBe(403)
    expect(badMtls.headers.get('content-type')).toContain('application/problem+json')

    expect((await CanaryMintAction.handle(makeMockRequest({ headers, jsonBody: { placementLabel: 'Decoy' } }))).status).toBe(201)
    expect((await CanaryListAction.handle(makeMockRequest({ headers }))).status).toBe(200)
  })
})
