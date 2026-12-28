import { describe, expect, it } from 'bun:test'
import { DiseaseRiskAction } from '../../app/Actions/Agronomy/CropProtectionActions'
import { GapSubsidyAction, GrossMarginAction } from '../../app/Actions/Agronomy/FarmFinanceActions'
import { WaterBalanceAction } from '../../app/Actions/Agronomy/WaterActions'
import { FlightBlackboxIngestAction, FlightBlackboxListAction } from '../../app/Actions/Fleet/FlightBlackboxAction'
import { HealthLiveAction, HealthReadyAction } from '../../app/Actions/Health/HealthProbesAction'
import { WeatherWindowAction } from '../../app/Actions/Agronomy/SprayComplianceAction'
import { RegionalAdvisoryListAction } from '../../app/Actions/Security/RegionalWatchAction'
import { composeSecurityAlertEmail } from '../../app/Mail/SecurityAlertEmail'
import { composeWeeklyHoldingDigest } from '../../app/Mail/WeeklyHoldingDigest'
import { resolveSafeRequestId } from '../../app/Middleware/RequestCorrelation'
import { evaluateCropDiseaseRisk } from '../../app/Support/agronomy/disease-models'
import { computeSoilWaterBalance } from '../../app/Support/agronomy/evapotranspiration'
import { estimateGapEcoSchemeSubsidies } from '../../app/Support/agronomy/gap-subsidy'
import { computeFieldGrossMargin } from '../../app/Support/agronomy/gross-margin'
import { ownedFarmIds } from '../../app/Support/farmer-ownership'
import { analyzeAndRecordFlightBlackbox, listFlightBlackboxRecords } from '../../app/Support/fleet/flight-blackbox'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { encodeGeohash5, publishRegionalAdvisory, queryRegionalAdvisories } from '../../app/Support/security/regional-watch'
import { publicDiscoveryPaths, siteDiscoveryDocuments } from '../../app/Support/site-discovery'
import { grantFarmTeamAccess } from '../../app/Support/team/access'

function makeMockRequest(options: {
  headers?: Record<string, string>
  query?: Record<string, unknown>
  jsonBody?: Record<string, unknown>
} = {}) {
  const hdrs = new Headers(options.headers ?? {})
  const query = options.query ?? {}
  return {
    url: 'https://openfarm.ing/api/test',
    headers: hdrs,
    jsonBody: options.jsonBody,
    get(key: string) {
      return query[key] ?? options.jsonBody?.[key]
    },
    getParam() {
      return undefined
    },
  } as unknown as RequestInstance
}

describe('Farm Finance (Deckungsbeitrag & GAP Subsidies), Disease Risk & FAO-56 Water Balance', () => {
  it('computes positive Deckungsbeitrag gross-margin lift and realistic dock break-even hectares', () => {
    const gm = computeFieldGrossMargin({
      crop: 'Winter wheat',
      hectares: 150,
      expectedYieldTonnesHa: 8.4,
      marketPriceEurPerTonne: 220,
      seedCostEurHa: 95,
      blanketFertiliserEurHa: 240,
      blanketPlantProtectionEurHa: 170,
      blanketMachineryFuelEurHa: 145,
      targetedAreaShare: 0.22,
      droneServiceCostEurHa: 28,
      expectedYieldUpliftPercent: 2.5,
    })
    expect(gm.marginGainEurHa).toBeGreaterThan(100)
    expect(gm.totalHoldingGainEur).toBeGreaterThan(15_000)
    expect(gm.chemicalSavingsEurHa).toBeGreaterThan(100)
    expect(gm.breakEvenHectaresForOwnDock).toBeLessThan(150)
  })

  it('estimates annual EU CAP / German GAP Öko-Regelungen eco-scheme revenue across ÖR 1a, 2, 4, 6', () => {
    const est = estimateGapEcoSchemeSubsidies({
      farmName: 'Hofgut Lindenbach',
      applicationYear: 2026,
      arableHectares: 120,
      nonProductiveStripHectares: 4,
      diverseCropRotationEligible: true,
      extensiveGrasslandHectares: 30,
      chemicalFreeArableHectares: 20,
    })
    expect(est.measures).toHaveLength(4)
    // Tiered German GAP ÖR 1a: 1.2 ha * 1300 + 1.2 ha * 500 + 1.6 ha * 300 = 2640 EUR
    // ÖR 2 leaves the 4 ha of fallow out; ÖR 4 pays 100 EUR/ha in 2026.
    expect(est.totalEstimatedAnnualEur).toBe(2640 + 116 * 60 + 30 * 100 + 20 * 150)
  })

  it('triggers high_scout_now on Septoria, flowering Fusarium, Phytophthora late blight, and bud-stage Rapsglanzkaefer', () => {
    const wheat = evaluateCropDiseaseRisk({
      crop: 'winter_wheat',
      bbchStage: 65,
      avgTempC: 19,
      relativeHumidityPercent: 88,
      rainfall48hMm: 14,
      leafWetnessHours48h: 22,
    })
    expect(wheat.overallRisk).toBe('high_scout_now')
    expect(wheat.pathogens).toHaveLength(2)
    expect(wheat.pathogens.every(p => p.risk === 'high_scout_now')).toBe(true)

    const potato = evaluateCropDiseaseRisk({
      crop: 'potato',
      bbchStage: 45,
      avgTempC: 18,
      relativeHumidityPercent: 92,
      rainfall48hMm: 8,
      leafWetnessHours48h: 20,
    })
    expect(potato.overallRisk).toBe('high_scout_now')

    const rape = evaluateCropDiseaseRisk({
      crop: 'oilseed_rape',
      bbchStage: 55,
      avgTempC: 19,
      relativeHumidityPercent: 55,
      rainfall48hMm: 0,
      leafWetnessHours48h: 2,
    })
    expect(rape.overallRisk).toBe('high_scout_now')
    expect(rape.pathogens[0]?.recommendedCapability).toBe('pest-monitoring')
  })

  it('computes FAO-56 ET0 water balance and prescribes deficit irrigation when nFK drops below 50%', () => {
    const dry = computeSoilWaterBalance({
      crop: 'potato',
      bbchStage: 55,
      tMinC: 15,
      tMaxC: 31,
      effectiveRainfallMm7d: 0,
      soilAvailableWaterCapacityMm: 100,
      currentSoilWaterPercentNfk: 52,
    })
    expect(dry.et0MmPerDay).toBeGreaterThan(4)
    expect(dry.projectedNfkPercent).toBeLessThan(50)
    expect(dry.recommendedIrrigationMm).toBeGreaterThan(20)
  })
})

describe('Flight Black-Box Telemetry, Regional Rural Watch, Mailers & Audit Fixes', () => {
  it('grounds airframes on cell sag / ESC thermal delta / RMS vibration and persists SHA-256 EASA logbook', () => {
    const bad = analyzeAndRecordFlightBlackbox({
      farmId: 601,
      assetSerial: 'OF-CLASSB-01',
      flightId: 'test-601', flownAt: new Date().toISOString(),
      missionPurpose: 'targeted-weed-control',
      durationMinutes: 21,
      maxCellVoltageSagV: 0.42,
      maxMotorTempDeltaC: 16,
      rmsVibrationMs2: 39,
      rtkFixLossPercent: 18,
      minBatteryReservePercent: 18,
    })
    expect(bad.groundingRequired).toBe(true)
    expect(bad.anomalies).toHaveLength(5)
    expect(bad.logEntrySha256).toHaveLength(64)
    expect(listFlightBlackboxRecords(601).some(r => r.logId === bad.logId)).toBe(true)
  })

  it('coarsens regional advisories to 5 km Geohash cells, queries 9-cell neighborhoods, and strips PII', () => {
    const pub = publishRegionalAdvisory({
      farmId: 7001,
      latitude: 48.621,
      longitude: 12.184,
      category: 'predator_sighting',
      severity: 'critical',
      summary: 'Wolf seen near creek; contact anna@hof.de or +49 170 5551234 plate LA-OF 404.',
    })
    expect(pub.geohash5).toBe(encodeGeohash5(48.621, 12.184))
    expect(pub.summary).not.toContain('anna@hof.de')
    expect(pub.summary).not.toContain('5551234')
    expect(pub.summary).not.toContain('LA-OF 404')

    const queried = queryRegionalAdvisories(48.63, 12.19)
    expect(queried.cellsQueried).toHaveLength(9)
    expect(queried.advisories.some(a => a.advisoryId === pub.advisoryId)).toBe(true)
  })

  it('composes HTML-escaped, zero-em-dash weekly digests and Tier-3 critical security alerts', async () => {
    const digest = await composeWeeklyHoldingDigest({
      recipientName: 'Anna <Farmer>',
      farmName: 'Hofgut Lindenbach',
      locale: 'en',
      week: '2026-06-15',
      flightsCompleted: 6,
      openDetections: 14,
      securityMode: 'night_armed',
      openSecurityIncidents: 0,
      expiryWarnings: [{ kind: 'sora_permit', severity: 'warning', message: 'EASA SORA night permit expires in 14 days', daysLeft: 14 }],
      waitingPeriods: [{ summary: 'Field <Nord>: harvest allowed again', startsAt: '2026-06-18T08:00:00.000Z' }],
      dashboardUrl: 'https://openfarm.ing/dashboard',
      accountUrl: 'https://openfarm.ing/account',
      unsubscribeUrl: 'https://openfarm.ing/unsubscribe?token=t',
    })
    expect(digest.html).toContain('Anna &lt;Farmer&gt;')
    expect(digest.html).toContain('Field &lt;Nord&gt;: harvest allowed again')
    expect(digest.text).toContain('- Field <Nord>: harvest allowed again (')
    expect(digest.html).not.toContain('\u2014')
    expect(digest.text).not.toContain('\u2014')

    const alert = await composeSecurityAlertEmail({
      facts: { kind: 'incident', occurredAt: '2026-06-15T23:14:00Z', incidentId: 91, threatKind: 'fire_hotspot', severity: 'critical', zone: 'North <Yard> Gate' },
      farmName: 'Hofgut\r\nBcc: x@evil.test',
      recipient: 'owner',
      locale: 'en',
      consoleUrl: 'https://openfarm.ing/dashboard/security',
    })
    expect(alert.subject).toBe('Fire hotspot at Hofgut Bcc: x@evil.test')
    expect(alert.html).toContain('North &lt;Yard&gt; Gate')
    expect(alert.text).toContain('16 June 2026')
  })

  it('fixes discovery robots/sitemap, resolves delegated grants in ownedFarmIds, and protects X-Request-Id', async () => {
    const paths = publicDiscoveryPaths()
    expect(paths).toContain('/playground/agronomy')
    expect(paths).toContain('/api-docs')
    const docs = siteDiscoveryDocuments()
    expect(docs['robots.txt']).toContain('Disallow: /rescue')
    expect(docs['robots.txt']).toContain('Disallow: /de/rescue')
    expect(docs['robots.txt']).toContain('Disallow: /nl/rescue')

    grantFarmTeamAccess({
      farmId: 888,
      email: 'delegated-scope@hof.de',
      displayName: 'Co-Manager',
      role: 'co_manager',
      invitedByUserId: 1,
    })
    // Unverified emails must NOT inherit delegated holdings.
    expect(await ownedFarmIds({ id: 999999, email: 'delegated-scope@hof.de', emailVerified: false })).not.toContain(888)
    // Verified holding-wide co_manager inherits the holding.
    const ids = await ownedFarmIds({ id: 999999, email: 'delegated-scope@hof.de', emailVerified: true })
    expect(ids).toContain(888)
    // Restricted roles (contractor) or field-scoped grants do NOT get unrestricted ownedFarmIds access.
    grantFarmTeamAccess({
      farmId: 889,
      email: 'contractor-only@hof.de',
      displayName: 'Contractor',
      role: 'contractor',
      invitedByUserId: 1,
    })
    expect(await ownedFarmIds({ id: 999998, email: 'contractor-only@hof.de', emailVerified: true })).not.toContain(889)

    expect(resolveSafeRequestId(new Headers({ 'x-request-id': 'req_valid_123456' }))).toBe('req_valid_123456')
    const rejectedSpaces = resolveSafeRequestId(new Headers({ 'x-request-id': 'bad id with spaces!' }))
    expect(rejectedSpaces).not.toBe('bad id with spaces!')
    const safeId = resolveSafeRequestId({ get: () => 'evil\r\nFAKE' } as unknown as Headers)
    expect(safeId).not.toContain('\n')
  })

  it('serves E2E handlers (finance, disease, water, blackbox via scoped key, regional watch, health probes)', async () => {
    expect((await GrossMarginAction.handle(makeMockRequest({ jsonBody: { hectares: 100 } }))).status).toBe(422)
    expect((await GapSubsidyAction.handle(makeMockRequest({ jsonBody: { arableHectares: 100, diverseCropRotationEligible: true } }))).status).toBe(422)
    expect((await DiseaseRiskAction.handle(makeMockRequest({ jsonBody: { crop: 'winter_wheat', bbchStage: 65 } }))).status).toBe(422)
    expect((await WaterBalanceAction.handle(makeMockRequest({ jsonBody: { crop: 'potato' } }))).status).toBe(422)

    const edgeKey = createFarmApiKey({ farmId: 602, userId: 1, label: 'Edge Blackbox', scopes: ['edge:ingest', 'fleet:read'] })
    const ingestRes = await FlightBlackboxIngestAction.handle(makeMockRequest({
      headers: { Authorization: `Bearer ${edgeKey.plaintext}` },
      jsonBody: { assetSerial: 'OF-A-77', maxCellVoltageSagV: 0.12 },
    }))
    expect(ingestRes.status).toBe(201)
    const listRes = await FlightBlackboxListAction.handle(makeMockRequest({
      headers: { Authorization: `Bearer ${edgeKey.plaintext}` },
    }))
    expect(listRes.status).toBe(200)

    expect((await RegionalAdvisoryListAction.handle(makeMockRequest({ query: { lat: 48.62, lon: 12.18 } }))).status).toBe(200)
    // Without a position there is no neighbourhood to answer for.
    expect((await RegionalAdvisoryListAction.handle(makeMockRequest({ query: {} }))).status).toBe(422)
    // The spray window is judged on readings from site, or on weather at the
    // position given, and never on another place's weather.
    const onSite = await WeatherWindowAction.handle(makeMockRequest({ jsonBody: { airTempC: 18, relativeHumidityPercent: 60 } }))
    expect(onSite.status).toBe(200)
    expect(((await onSite.json()) as { data: { weather: unknown } }).data.weather).toBeNull()
    expect((await WeatherWindowAction.handle(makeMockRequest({ jsonBody: {} }))).status).toBe(422)

    const liveRes = await HealthLiveAction.handle(makeMockRequest({ headers: { 'x-request-id': 'probe_12345678' } }))
    expect(liveRes.status).toBe(200)
    expect(liveRes.headers.get('x-request-id')).toBe('probe_12345678')

    const readyRes = await HealthReadyAction.handle(makeMockRequest())
    expect(readyRes.status).toBe(200)

    // The runbook shows this answer: the same fields and the same checks.
    const answer = await readyRes.json() as { checks: Array<{ name: string, critical: boolean }> }
    const shown = /`\/ready` answers with one entry per check:\n\n```json\n([\s\S]+?)```/.exec(await Bun.file('docs/guide/operations.md').text())![1]!
    const documented = JSON.parse(shown) as typeof answer
    expect(Object.keys(documented)).toEqual(Object.keys(answer))
    expect(documented.checks.map(({ name, critical }) => ({ name, critical }))).toEqual(answer.checks.map(({ name, critical }) => ({ name, critical })))
  })
})
