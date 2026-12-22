import { describe, expect, it } from 'bun:test'
import { DockEnergyAction, MissionSplitAction, WeatherWindowAction } from '../../app/Actions/Agronomy/SprayComplianceAction'
import HealthMetricsAction from '../../app/Actions/Security/HealthMetricsAction'
import { evaluateFarmerGdprErasure } from '../../app/Support/account-gdpr'
import { planMultiSortieMission } from '../../app/Support/agronomy/mission-planner'
import {
  buildSprayJournal,
  evaluateBeeProtectionGate,
  evaluateDeltaTSprayWindow,
} from '../../app/Support/agronomy/spray-compliance'
import { fetchFieldWeather } from '../../app/Support/agronomy/weather-provider'
import { forecastDockEnergyAutonomy } from '../../app/Support/fleet/dock-energy'
import { computeGeodesicHectares, hasSelfIntersection, parseParcelBoundary } from '../../app/Support/geospatial/parcel-import'
import { createFarmApiKey, rotateFarmApiKey, verifyFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import {
  buildSignedHoldingWebhook,
  listWebhooksForFarm,
  registerHoldingWebhook,
  rotateHoldingWebhookSecret,
} from '../../app/Support/integrations/webhooks'
import { createHoldingSseResponse, holdingSseSubscriberCount, publishHoldingEvent, recentHoldingEvents } from '../../app/Support/realtime/stream-hub'
import { fanOutSecurityEvent } from '../../app/Support/security/fanout'
import { buildLivestockPastureRegisterCsv, buildPredatorCompensationDossier } from '../../app/Support/security/predator-dossier'
import { grantFarmTeamAccess, hasFarmPermission, listTeamGrants, revokeFarmTeamAccess } from '../../app/Support/team/access'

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

describe('Wave 5: Spray microclimate, BienSchV pollinator gate, Spritzbuch & Weather', () => {
  it('evaluates Delta-T inversion, optimal, and high-evaporation bands accurately', () => {
    const inversion = evaluateDeltaTSprayWindow(10, 96)
    expect(inversion.band).toBe('inversion_drift_risk')
    expect(inversion.sprayPermitted).toBe(false)

    const optimal = evaluateDeltaTSprayWindow(18, 60)
    expect(optimal.band).toBe('optimal')
    expect(optimal.sprayPermitted).toBe(true)

    const hotDry = evaluateDeltaTSprayWindow(34, 22)
    expect(hotDry.band).toBe('prohibited_evaporation')
    expect(hotDry.sprayPermitted).toBe(false)
  })

  it('enforces German Bienenschutzverordnung B1, B2, and B4 rules', () => {
    const b1Flowering = evaluateBeeProtectionGate({
      beeClass: 'B1',
      cropFloweringOrHoneydew: true,
      floweringWeedsInField: false,
      localHour24: 21,
    })
    expect(b1Flowering.allowed).toBe(false)

    const b2Daytime = evaluateBeeProtectionGate({
      beeClass: 'B2',
      cropFloweringOrHoneydew: false,
      floweringWeedsInField: true,
      localHour24: 13,
    })
    expect(b2Daytime.allowed).toBe(false)

    const b2Evening = { beeClass: 'B2' as const, cropFloweringOrHoneydew: true, floweringWeedsInField: false, localHour24: 21 }
    expect(evaluateBeeProtectionGate({ ...b2Evening, sunsetHourLocal24: 20.75 }).allowed).toBe(true)
    // In June the sun is still up at 21:00, so the hour alone proves nothing.
    expect(evaluateBeeProtectionGate(b2Evening).allowed).toBe(false)

    const b4 = evaluateBeeProtectionGate({
      beeClass: 'B4',
      cropFloweringOrHoneydew: true,
      floweringWeedsInField: true,
      localHour24: 12,
    })
    expect(b4.allowed).toBe(true)
  })

  it('builds a SHA-256 sealed PflSchG §11 Spray Journal with formula-safe CSV', () => {
    const journal = buildSprayJournal('Hofgut Lindenbach', [{
      entryId: 'SPR-1-10',
      appliedAt: '2026-04-18T06:40:00Z',
      fieldName: '=MALICIOUS("field")',
      crop: 'Winter wheat',
      treatedHectares: 4.34,
      productName: 'Spot Herbicide',
      bvlRegistrationNo: 'BVL-008412-00',
      rateLPerHa: 1.2,
      beeClass: 'B4',
      operatorCertificateId: 'SKN-DE-77',
      windSpeedMs: 2.5,
      deltaTC: 4.8,
      waterwayBufferM: 15,
      retainUntil: '2029-04-18',
    }])
    expect(journal.journalSha256).toHaveLength(64)
    expect(journal.csv).toContain('"\'=MALICIOUS(""field"")"')
    expect(journal.retentionYears).toBe(3)
    // Made before the record held these: named, not passed over.
    expect(journal.incomplete).toEqual([{ entryId: 'SPR-1-10', missing: ['eppo_code', 'type_of_use', 'location', 'operator_name'] }])
  })

  it('falls back cleanly when live weather upstream fails and serves offline forecast', async () => {
    const failingFetch = (async () => {
      throw new Error('upstream timeout')
    }) as unknown as typeof fetch

    const snap = await fetchFieldWeather(48.62, 12.18, { live: true, fetchImpl: failingFetch })
    expect(snap.source).toBe('offline-fallback')
    // The stand-in forecast says nothing about tonight's frost.
    expect(snap.frostRisk.risk).toBe('not_assessed')
    expect(snap.deltaT.deltaTC).toBeGreaterThan(0)
  })
})

describe('Wave 5: Multi-sortie mission splitter, Solar dock energy & Geospatial import', () => {
  it('never violates >=25% battery reserve or tank ceiling across 50 randomized mission plans', () => {
    for (let i = 0; i < 50; i++) {
      const treatedHa = 1 + (i * 1.37) % 40
      const tankL = 10 + (i * 3) % 40
      const rateL = 5 + (i * 2.5) % 30
      const plan = planMultiSortieMission({
        fieldName: `Parcel ${i}`,
        treatedHectares: treatedHa,
        applicationRateLPerHa: rateL,
        tankCapacityL: tankL,
        batteryEnduranceMinutes: 14 + (i % 12),
        coverageRateHaPerMin: 0.15 + (i % 5) * 0.05,
        minBatteryReservePercent: 25,
        returnMinutes: 2,
      })

      expect(plan.sortieCount).toBeGreaterThanOrEqual(1)
      for (const s of plan.sorties) {
        expect(s.estimatedLandingReservePercent).toBeGreaterThanOrEqual(25)
        expect(s.tankLoadL).toBeLessThanOrEqual(tankL + 0.01)
      }
    }
  })

  it('throttles scouting flights when off-grid solar dock faces cold dark weather', () => {
    const critical = forecastDockEnergyAutonomy({
      dockName: 'Alpine Dock',
      batteryCapacityWh: 4000,
      currentSocPercent: 32,
      solarArrayWattsPeak: 400,
      expectedSunHoursNext48h: 1,
      baseLoadWatts: 40,
      ambientTempC: -4,
      plannedDroneCharges48h: 6,
      energyPerDroneChargeWh: 380,
    })
    expect(critical.status).toBe('critical_security_only')
    expect(critical.throttleNonCriticalFlights).toBe(true)

    const sunny = forecastDockEnergyAutonomy({
      dockName: 'Bavaria Dock',
      batteryCapacityWh: 6000,
      currentSocPercent: 85,
      solarArrayWattsPeak: 1200,
      expectedSunHoursNext48h: 16,
      baseLoadWatts: 30,
      ambientTempC: 18,
      plannedDroneCharges48h: 4,
      energyPerDroneChargeWh: 380,
    })
    expect(sunny.status).toBe('healthy')
    expect(sunny.throttleNonCriticalFlights).toBe(false)
  })

  it('parses GeoJSON & KML boundaries, rejects self-intersecting bowties, and preserves area invariance', () => {
    const geojson = JSON.stringify({
      type: 'Feature',
      properties: { SCHLAGNAME: 'Nordfeld 4' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[10.0, 52.6], [10.004, 52.6], [10.004, 52.603], [10.0, 52.603], [10.0, 52.6]]],
      },
    })
    const parsedGeo = parseParcelBoundary(geojson)
    expect(parsedGeo.ok).toBe(true)
    if (parsedGeo.ok) {
      expect(parsedGeo.parcels[0]?.name).toBe('Nordfeld 4')
      expect(parsedGeo.parcels[0]?.hectares).toBeGreaterThan(8)
      expect(parsedGeo.parcels[0]?.hectares).toBeLessThan(11)
      expect(parsedGeo.parcels[0]?.normalizedBoundary.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1)).toBe(true)
    }

    const kml = `<kml><Document><name>Wiese Ost</name><Polygon><outerBoundaryIs><LinearRing><coordinates>10.0,52.6,0 10.003,52.6,0 10.003,52.602,0 10.0,52.602,0 10.0,52.6,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Document></kml>`
    const parsedKml = parseParcelBoundary(kml)
    expect(parsedKml.ok).toBe(true)

    const bowtie = JSON.stringify({
      type: 'Polygon',
      coordinates: [[[10.0, 52.6], [10.004, 52.603], [10.004, 52.6], [10.0, 52.603], [10.0, 52.6]]],
    })
    expect(parseParcelBoundary(bowtie).ok).toBe(false)

    // Fuzz: area invariance across longitude shifts & non-self-intersection on axis-aligned boxes
    for (let i = 0; i < 30; i++) {
      const lon0 = 5 + i * 0.4
      const ring: Array<[number, number]> = [
        [lon0, 51.0],
        [lon0 + 0.002, 51.0],
        [lon0 + 0.002, 51.002],
        [lon0, 51.002],
      ]
      expect(hasSelfIntersection(ring)).toBe(false)
      expect(computeGeodesicHectares(ring)).toBeCloseTo(3.11, 1)
    }
  })
})

describe('Wave 5: SSE, Webhooks, Scoped API Keys, Team Delegation, Predator Dossier & GDPR Art. 17', () => {
  it('streams SSE events with Last-Event-ID replay and tears down cleanly on abort', () => {
    const ev1 = publishHoldingEvent(901, 'incident.created', { id: 1 })
    publishHoldingEvent(901, 'emergency.halt', { reason: 'test' })
    expect(recentHoldingEvents(901, ev1.id)).toHaveLength(1)

    const ac = new AbortController()
    const res = createHoldingSseResponse(901, { lastEventId: ev1.id, signal: ac.signal })
    expect(res.status).toBe(200)
    expect(holdingSseSubscriberCount(901)).toBe(1)
    ac.abort()
    expect(holdingSseSubscriberCount(901)).toBe(0)
  })

  it('rejects SSRF webhooks, emits dual-secret rotation signatures, and pauses after 5 failures', async () => {
    const blocked = registerHoldingWebhook({ farmId: 902, label: 'Bad', url: 'http://169.254.169.254/latest', events: ['*'] })
    expect(blocked.ok).toBe(false)

    const reg = registerHoldingWebhook({ farmId: 902, label: 'VdS', url: 'https://vds.example.de/hook', events: ['incident.escalated'] })
    expect(reg.ok).toBe(true)
    if (!reg.ok)
      return

    const rot = rotateHoldingWebhookSecret(902, reg.subscription.id)
    expect(rot.ok).toBe(true)
    if (!rot.ok)
      return
    const signed = buildSignedHoldingWebhook(
      { url: reg.subscription.url, secret: rot.secret, previousSecret: reg.secret },
      'incident.escalated',
      { id: 7 },
    )
    expect(signed.headers['X-OpenFarming-Signature']).toContain('v1=')
    expect(signed.headers['X-OpenFarming-Signature']).toContain('v1_prev=')

    const failFetch = (async () => new Response('err', { status: 502 })) as unknown as typeof fetch
    for (let i = 0; i < 5; i++)
      await fanOutSecurityEvent('incident.escalated', { farm_id: 902, id: i + 1, status: 'escalated' }, { fetchImpl: failFetch })
    const persisted = listWebhooksForFarm(902).find(item => item.id === reg.subscription.id)
    expect(persisted?.active).toBe(false)
  })

  it('mints, verifies, rotates with grace window, and enforces scopes on machine API keys', () => {
    const now = new Date('2026-07-01T12:00:00Z')
    const created = createFarmApiKey({ farmId: 903, userId: 7, label: 'Dock 1', scopes: ['edge:ingest', 'security:read'], now })
    expect(verifyFarmApiKey(created.plaintext, 'edge:ingest', now).valid).toBe(true)
    expect(verifyFarmApiKey(created.plaintext, 'fleet:read', now).valid).toBe(false)

    const rot = rotateFarmApiKey(903, created.record.id, 30, now)
    expect(rot.ok).toBe(true)
    if (rot.ok) {
      expect(verifyFarmApiKey(rot.plaintext, 'edge:ingest', now).valid).toBe(true)
      expect(verifyFarmApiKey(created.plaintext, 'edge:ingest', new Date('2026-07-01T12:10:00Z')).usedPreviousKey).toBe(true)
      expect(verifyFarmApiKey(created.plaintext, 'edge:ingest', new Date('2026-07-01T13:00:00Z')).valid).toBe(false)
    }
  })

  it('enforces team delegation roles, field scopes, expiry, and revocation', () => {
    const now = new Date('2026-07-01T12:00:00Z')
    const res = grantFarmTeamAccess({
      farmId: 904,
      email: 'contractor@example.de',
      displayName: 'Lohnbetrieb',
      role: 'contractor',
      fieldIds: [12],
      validDays: 7,
      invitedByUserId: 1,
      now,
    })
    expect(res.ok).toBe(true)
    if (!res.ok)
      return

    expect(hasFarmPermission(res.grant, 'prescriptions:read', 12, now)).toBe(true)
    expect(hasFarmPermission(res.grant, 'prescriptions:read', 99, now)).toBe(false)
    expect(hasFarmPermission(res.grant, 'emergency:halt', 12, now)).toBe(false)
    expect(hasFarmPermission(res.grant, 'prescriptions:read', 12, new Date('2026-08-01T00:00:00Z'))).toBe(false)

    expect(revokeFarmTeamAccess(904, res.grant.id)).toBe(true)
    const revokedGrant = listTeamGrants(904).find(g => g.id === res.grant.id)!
    expect(hasFarmPermission(revokedGrant, 'prescriptions:read', 12, now)).toBe(false)
  })

  it('compiles signed Wolfsriss dossiers, HI-Tier pasture CSV, and GDPR Art. 17 erasure receipts', () => {
    const dossier = buildPredatorCompensationDossier({
      farmName: 'Heidehof',
      region: 'Niedersachsen',
      incidentId: 55,
      detectedAt: '2026-09-12T02:14:00Z',
      threatKind: 'predator',
      severity: 'critical',
      zoneLabel: 'East Sheep Paddock',
      fence: { kv: 6.4, at: '2026-09-12T02:10:00.000Z', sensorName: 'East energiser' },
      evidenceChainSha256: 'a'.repeat(64),
      legalHoldActive: true,
      legalHoldRef: 'POL-NI-2026-881',
      herdSpecies: 'sheep',
      headBefore: 60,
      headAffected: 1,
      summary: 'Confirmed wolf breach despite 6.4 kV fence baseline.',
    })
    expect(dossier.dossierSha256).toHaveLength(64)
    expect(dossier.herdProtectionProof.meetsBasicWolfProtectionStandard).toBe(true)

    const csv = buildLivestockPastureRegisterCsv('Heidehof', [{
      moveId: 1,
      herdName: 'East Flock',
      species: 'sheep',
      headCount: 60,
      missing: 0,
      fromField: 'Paddock A',
      toField: 'Paddock B',
      status: 'complete',
      reason: 'rotation',
      movedAt: '2026-09-10T07:00:00Z',
    }])
    expect(csv).toContain('Heidehof,1,East Flock,sheep,60')

    const erasure = evaluateFarmerGdprErasure(7, [
      { category: 'profile', recordCount: 1 },
      { category: 'spray_journal', recordCount: 4, statutoryRetainUntil: '2029-12-31T00:00:00Z' },
      { category: 'security_evidence', recordCount: 1, legalHoldActive: true },
    ], new Date('2026-09-12T00:00:00Z'))
    expect(erasure.canDeleteImmediately).toBe(false)
    expect(erasure.receiptSha256).toHaveLength(64)
  })
})

describe('Wave 5: E2E Action handler checks', () => {
  it('serves WeatherWindowAction, MissionSplitAction, DockEnergyAction, and enriched OpenMetrics', async () => {
    const refused = async (action: { handle: (request: never) => unknown }, jsonBody: Record<string, unknown>) => {
      const res = await action.handle(makeMockRequest({ jsonBody }) as never) as Response
      return [res.status, (await res.json() as { missingFields?: string[] }).missingFields]
    }
    const bees = { airTempC: 19, relativeHumidityPercent: 55, beeClass: 'B1', cropFloweringOrHoneydew: true, localHour24: 15 }
    expect(await refused(WeatherWindowAction, bees)).toEqual([422, ['floweringWeedsInField', 'tankMixContainsPyrethroid', 'tankMixContainsAzoleFungicide', 'tankMixContainsOtherInsecticide']])
    const wRes = await WeatherWindowAction.handle(makeMockRequest({
      jsonBody: { ...bees, floweringWeedsInField: false, tankMixContainsPyrethroid: false, tankMixContainsAzoleFungicide: false, tankMixContainsOtherInsecticide: false },
    }))
    expect(wRes.status).toBe(200)
    const wJson = await wRes.json() as { ok: boolean, data: { deltaT: { sprayPermitted: boolean }, beeProtection: { allowed: boolean } } }
    expect(wJson.data.deltaT.sprayPermitted).toBe(true)
    expect(wJson.data.beeProtection.allowed).toBe(false)

    expect((await refused(MissionSplitAction, { fieldName: 'Nord', treatedHectares: 15 }))[0]).toBe(422)
    const mRes = await MissionSplitAction.handle(makeMockRequest({
      jsonBody: { fieldName: 'Nord', treatedHectares: 15, applicationRateLPerHa: 20, tankCapacityL: 30, batteryEnduranceMinutes: 18, coverageRateHaPerMin: 0.22, returnMinutes: 2 },
    }))
    expect(mRes.status).toBe(200)
    const mJson = await mRes.json() as { ok: boolean, data: { sortieCount: number } }
    expect(mJson.data.sortieCount).toBeGreaterThan(1)

    const dock = { currentSocPercent: 25, expectedSunHoursNext48h: 1, ambientTempC: -2 }
    expect((await refused(DockEnergyAction, dock))[0]).toBe(422)
    const dRes = await DockEnergyAction.handle(makeMockRequest({
      jsonBody: { ...dock, batteryCapacityWh: 5120, solarArrayWattsPeak: 800, baseLoadWatts: 35, plannedDroneCharges48h: 6, energyPerDroneChargeWh: 380 },
    }))
    expect(dRes.status).toBe(200)
    const dJson = await dRes.json() as { ok: boolean, data: { throttleNonCriticalFlights: boolean } }
    expect(dJson.data.throttleNonCriticalFlights).toBe(true)

    const metricsRes = await HealthMetricsAction.handle(makeMockRequest())
    const text = await metricsRes.text()
    expect(text).toContain('openfarming_sse_subscribers')
    expect(text).toContain('openfarming_circuit_breaker_open')
    expect(text).toContain('openfarming_webhook_failures_total')
    expect(text).toContain('openfarming_sqlite_wal_bytes')
  })
})
