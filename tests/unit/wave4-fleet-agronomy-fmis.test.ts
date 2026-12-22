import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import FieldScienceAction from '../../app/Actions/Agronomy/FieldScienceAction'
import OpenApiAction from '../../app/Actions/Catalog/OpenApiAction'
import HealthMetricsAction from '../../app/Actions/Security/HealthMetricsAction'
import { KitzrettungShowAction } from '../../app/Actions/Security/KitzrettungRescueAction'
import PrescriptionIsoxmlAction from '../../app/Actions/Security/PrescriptionIsoxmlAction'
import { buildFarmerGdprExport, redactPersonalSecrets } from '../../app/Support/account-gdpr'
import {
  analyzeRecurringHotspots,
  assessFrostInversionRisk,
  assessSoilTrafficability,
  computeCarbonMrvSummary,
  computeCropWaterStress,
} from '../../app/Support/agronomy/field-science'
import { completeContractorTicket, contractorBilling, createContractorTicket } from '../../app/Support/fleet/contractor-tickets'
import {
  buildContractorBillingCsv,
  detectFleetConflicts,
  evaluateAssetAirworthiness,
} from '../../app/Support/fleet/maintenance'
import {
  buildHoldingCalendarIcs,
  buildKitzrettungGpx,
  buildKitzrettungKml,
  buildOpenApi31Spec,
  sanitizeCsvCell,
  toSafeCsv,
} from '../../app/Support/interoperability'
import { recordScheduledJobHeartbeat, SCHEDULED_JOB_CADENCE_MS, scheduledJobHealth } from '../../app/Support/notifications/dispatcher'
import { createKitzrettungLink } from '../../app/Support/wildlife/kitzrettung'

function makeMockRequest(options: {
  url?: string
  headers?: Record<string, string>
  params?: Record<string, string>
  query?: Record<string, unknown>
  jsonBody?: Record<string, unknown>
} = {}) {
  const hdrs = new Headers(options.headers ?? {})
  const params = options.params ?? {}
  const query = options.query ?? {}
  return {
    url: options.url ?? 'https://openfarm.ing/api/test',
    headers: hdrs,
    jsonBody: options.jsonBody,
    get(key: string) {
      return query[key] ?? options.jsonBody?.[key]
    },
    getParam(key: string) {
      return params[key]
    },
  } as unknown as RequestInstance
}

describe('Wave 4: Fleet maintenance, conflict detection, and contractor billing', () => {
  const now = new Date('2026-06-15T08:00:00Z')

  it('approves an airworthy Class A drone with valid registration, cycles, inspection, and insurance', () => {
    const verdict = evaluateAssetAirworthiness({
      serial: 'OF-A-041',
      name: 'Scout Alpha',
      platform: 'drone_class_a',
      flightOrDriveHours: 142,
      hoursSinceLastInspection: 12,
      inspectionIntervalHours: 50,
      batteryCycles: 95,
      maxBatteryCycles: 300,
      operatorRegistrationId: 'DEU-OP-884129',
      insuranceExpiresAt: '2027-01-15T00:00:00Z',
    }, now)

    expect(verdict.dispatchPermitted).toBe(true)
    expect(verdict.status).toBe('airworthy')
    expect(verdict.blockingReasons).toHaveLength(0)
    expect(verdict.warnings).toHaveLength(0)
  })

  it('grounds assets for quarantined battery, cycle ceiling, overdue inspection, expired insurance, or stale OFR-1 E-Stop', () => {
    const droneVerdict = evaluateAssetAirworthiness({
      serial: 'OF-B-009',
      name: 'Sprayer Bravo',
      platform: 'drone_class_b',
      flightOrDriveHours: 410,
      hoursSinceLastInspection: 55,
      inspectionIntervalHours: 50,
      batteryCycles: 300,
      maxBatteryCycles: 300,
      batteryQuarantined: true,
      operatorRegistrationId: null,
      insuranceExpiresAt: '2026-05-01T00:00:00Z',
    }, now)

    expect(droneVerdict.dispatchPermitted).toBe(false)
    expect(droneVerdict.status).toBe('grounded')
    expect(droneVerdict.blockingReasons.length).toBeGreaterThanOrEqual(5)

    const roverVerdict = evaluateAssetAirworthiness({
      serial: 'OFR1-002',
      name: 'Yard Rover',
      platform: 'ofr1_rover',
      flightOrDriveHours: 80,
      hoursSinceLastInspection: 44,
      inspectionIntervalHours: 50,
      batteryCycles: 40,
      maxBatteryCycles: 500,
      insuranceExpiresAt: '2026-07-01T00:00:00Z',
      lastEstopTestAt: '2026-06-12T06:00:00Z',
    }, now)

    expect(roverVerdict.dispatchPermitted).toBe(false)
    expect(roverVerdict.blockingReasons.some(r => r.includes('E-Stop'))).toBe(true)
    expect(roverVerdict.warnings.length).toBeGreaterThanOrEqual(2)
  })

  it('detects overlapping fleet slots for the same serial and ignores non-overlapping or separate serials', () => {
    const conflicts = detectFleetConflicts([
      { bookingId: 'b1', assetSerial: 'OF-A-01', farmId: 1, farmName: 'Lindenbach', startsAt: '2026-06-16T06:00:00Z', endsAt: '2026-06-16T08:00:00Z' },
      { bookingId: 'b2', assetSerial: 'OF-A-01', farmId: 2, farmName: 'Suedhof', startsAt: '2026-06-16T07:30:00Z', endsAt: '2026-06-16T09:00:00Z' },
      { bookingId: 'b3', assetSerial: 'OF-A-01', farmId: 3, farmName: 'Nordfeld', startsAt: '2026-06-16T09:00:00Z', endsAt: '2026-06-16T10:30:00Z' },
      { bookingId: 'b4', assetSerial: 'OF-B-02', farmId: 2, farmName: 'Suedhof', startsAt: '2026-06-16T06:30:00Z', endsAt: '2026-06-16T08:30:00Z' },
    ])

    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]?.assetSerial).toBe('OF-A-01')
    expect(conflicts[0]?.firstBookingId).toBe('b1')
    expect(conflicts[0]?.secondBookingId).toBe('b2')
    expect(conflicts[0]?.overlapStart).toBe('2026-06-16T07:30:00.000Z')
    expect(conflicts[0]?.overlapEnd).toBe('2026-06-16T08:00:00.000Z')
    // A booking whose times cannot be read is refused, not left out of the check.
    expect(() => detectFleetConflicts([{ bookingId: 'b5', assetSerial: 'OF-A-01', farmId: 1, farmName: 'Lindenbach', startsAt: 'tomorrow', endsAt: '2026-06-16T08:00:00Z' }])).toThrow('b5')
  })

  it('builds formula-safe contractor billing CSV neutralizing spreadsheet DDE payloads', () => {
    const csv = buildContractorBillingCsv([
      { farmId: 1, farmName: '=CMD("calc")', contractorName: 'MR Bayern', ticketsCompleted: 4, billableHectares: 48.5, rateEurPerHa: 14, totalEur: 679, status: 'billable' },
      { farmId: 2, farmName: 'Hofgut, Nord', contractorName: null, ticketsCompleted: 0, billableHectares: 0, rateEurPerHa: null, totalEur: null, status: 'no_completed_tickets' },
    ])
    expect(csv).toContain('"\'=CMD(""calc"")"')
    expect(csv).toContain('"Hofgut, Nord"')
    expect(csv).not.toContain('null')
  })

  it('bills completed contractor tickets at their agreed rate, to the cent, and nothing else', () => {
    const farm = { id: 9402, name: 'Lindenbach' }
    expect(contractorBilling(farm)).toEqual([{ farmId: 9402, farmName: 'Lindenbach', contractorName: null, ticketsCompleted: 0, billableHectares: 0, rateEurPerHa: null, totalEur: null, status: 'no_completed_tickets' }])
    const work = (contractorName: string, rateEurPerHa: number, plannedHectares: number, actualHectares: number | null) => {
      const ticket = createContractorTicket({ farmId: farm.id, contractorName, taskKind: 'spot_spraying', fieldName: 'North', plannedHectares, rateEurPerHa })
      if (actualHectares !== null)
        completeContractorTicket({ farmId: farm.id, ticketId: ticket.ticketId, actualHectares, geofenceDeclared: true, windDeclared: true, declaredBy: 'owner@hof.de' })
    }
    work('MR Bayern', 24.35, 10, 10.13) // 246.67 (246.6655)
    work('MR Bayern', 24.35, 3, 3.01) // 73.29 (73.2935)
    work('MR Bayern', 31.5, 2, 2)
    work('Agrar Nord', 18, 5, null) // not done yet
    work('Agrar Nord', 18, 5, 9) // far over plan, so in review
    expect(contractorBilling(farm).map(r => [r.contractorName, r.ticketsCompleted, r.billableHectares, r.rateEurPerHa, r.totalEur])).toEqual([
      ['MR Bayern', 2, 13.14, 24.35, 319.96],
      ['MR Bayern', 1, 2, 31.5, 63],
    ])
  })
})

describe('Wave 4: Precision agronomy field science engines', () => {
  it('flags radiation frost mixing launch when a warm inversion layer sits above cold blossoms', () => {
    const verdict = assessFrostInversionRisk({
      airTempAt1_5mC: 0.1,
      inversionTempAt15mC: 3.4,
      dewPointC: -1.0,
      windSpeedMs: 0.6,
      cloudCoverOctas: 0,
    })

    expect(verdict.risk).toBe('critical_launch_mixing')
    expect(verdict.mixingFlightEffective).toBe(true)
    expect(verdict.inversionStrengthC).toBe(3.3)
  })

  it('computes CWSI deficit irrigation and recommends 0 mm when canopy is well watered', () => {
    const stressed = computeCropWaterStress({
      canopyTempC: 31.5,
      airTempC: 28.5,
      vaporPressureDeficitKpa: 2.2,
      cropType: 'potato',
    })
    expect(stressed.stressLevel).toBe('severe_stress')
    expect(stressed.recommendedIrrigationMm).toBeGreaterThan(15)

    const healthy = computeCropWaterStress({
      canopyTempC: 24.5,
      airTempC: 28.0,
      vaporPressureDeficitKpa: 2.2,
      cropType: 'winter_wheat',
    })
    expect(healthy.stressLevel).toBe('well_watered')
    expect(healthy.recommendedIrrigationMm).toBe(0)
  })

  it('guards against heavy tractor subsoil compaction and recommends drone or OFR-1 on wet clay', () => {
    const wetClay = assessSoilTrafficability({
      rainfallLast72hMm: 38,
      topsoilMoisturePercent: 42,
      clayPercent: 36,
      machineryAxleLoadTonnes: 11,
    })
    expect(wetClay.heavyTractorSafe).toBe(false)
    expect(wetClay.ofr1OrDroneRecommended).toBe(true)
    expect(wetClay.compactionRisk).toBe('high_subsoil_damage')

    const dryLoam = assessSoilTrafficability({
      rainfallLast72hMm: 2,
      topsoilMoisturePercent: 18,
      clayPercent: 16,
      machineryAxleLoadTonnes: 5,
    })
    expect(dryLoam.heavyTractorSafe).toBe(true)
    expect(dryLoam.compactionRisk).toBe('low')
  })

  it('computes EU CRCF carbon MRV summary with deterministic SHA-256 digest and clusters recurring hotspots', () => {
    const fixed = new Date('2026-10-01T00:00:00Z')
    const mrv1 = computeCarbonMrvSummary({
      farmName: 'Hofgut Lindenbach',
      seasonYear: 2026,
      coverCropHectares: 60,
      reducedTillageHectares: 120,
      avoidedHerbicidePassesHa: 180,
      avoidedNitrogenKg: 950,
    }, fixed)
    const mrv2 = computeCarbonMrvSummary({
      farmName: 'Hofgut Lindenbach',
      seasonYear: 2026,
      coverCropHectares: 60,
      reducedTillageHectares: 120,
      avoidedHerbicidePassesHa: 180,
      avoidedNitrogenKg: 950,
    }, fixed)

    expect(mrv1.totalTCo2e).toBeGreaterThan(70)
    expect(mrv1.auditDigestSha256).toHaveLength(64)
    expect(mrv1.auditDigestSha256).toBe(mrv2.auditDigestSha256)

    const hotspots = analyzeRecurringHotspots([
      { season: '2024', kind: 'weed', x: 0.21, y: 0.31 },
      { season: '2025', kind: 'weed', x: 0.23, y: 0.34 },
      { season: '2026', kind: 'weed', x: 0.22, y: 0.32 },
      { season: '2026', kind: 'disease', x: 0.88, y: 0.89 },
    ], 0.15)
    expect(hotspots).toHaveLength(1)
    expect(hotspots[0]?.count).toBe(3)
    expect(hotspots[0]?.seasons).toEqual(['2024', '2025', '2026'])
  })
})

describe('Wave 4: Interoperability (CSV, GPX, KML, ICS, OpenAPI 3.1) and GDPR Art. 15/20 export', () => {
  it('neutralizes all spreadsheet formula prefixes and formats GPX, KML, ICS, and OpenAPI 3.1 cleanly', () => {
    expect(sanitizeCsvCell('=1+1')).toBe("'=1+1")
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)")
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3")
    expect(sanitizeCsvCell('@HYPERLINK("https://evil.example")')).toBe('"\'@HYPERLINK(""https://evil.example"")"')
    expect(toSafeCsv(['a', 'b'], [[1, '=2']])).toBe("a,b\n1,'=2")

    const pins = [{ id: 'f1', label: 'Fawn <North>', lat: 52.6214, lon: 10.0812, confidence: 0.95, thermalDeltaC: 12.2, rescued: false }]
    const gpx = buildKitzrettungGpx('Meadow & Brook', pins)
    expect(gpx).toContain('<gpx version="1.1"')
    expect(gpx).toContain('lat="52.621400" lon="10.081200"')
    expect(gpx).toContain('Fawn &lt;North&gt;')

    const kml = buildKitzrettungKml('Meadow & Brook', pins)
    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">')
    expect(kml).toContain('<coordinates>10.081200,52.621400,0</coordinates>')

    const ics = buildHoldingCalendarIcs('Lindenbach', [{
      uid: 'flight-42',
      summary: 'Weed scan, Nord',
      description: 'Scheduled flight; 24.6 ha',
      startsAt: '2026-06-20T05:30:00Z',
    }])
    expect(ics).toContain('BEGIN:VCALENDAR')
    expect(ics).toContain('UID:flight-42@openfarm.ing')
    expect(ics).toContain('SUMMARY:Weed scan\\, Nord')
    expect(ics).toContain('END:VCALENDAR')

    const spec = buildOpenApi31Spec('https://openfarm.ing') as { openapi: string, paths: Record<string, unknown> }
    expect(spec.openapi).toBe('3.1.0')
    expect(spec.paths['/api/account/gdpr-export']).toBeDefined()
    expect(spec.paths['/api/agronomy/assess']).toBeDefined()
    expect(spec.paths['/api/fleet/summary']).toBeDefined()
  })

  it('recursively strips credentials, tokens, hashes, and TOTP secrets from GDPR Art. 15/20 exports', () => {
    const redacted = redactPersonalSecrets({
      email: 'anna@example.com',
      password: 'hashed-password',
      remember_token: 'tok_123',
      nested: {
        totp_secret: 'BASE32SECRET',
        api_key: 'sk_live',
        farmName: 'Hofgut',
        duress_pin_hash: 'abc',
      },
    }) as Record<string, any>

    expect(redacted.email).toBe('anna@example.com')
    expect(redacted.password).toBeUndefined()
    expect(redacted.remember_token).toBeUndefined()
    expect(redacted.nested.farmName).toBe('Hofgut')
    expect(redacted.nested.totp_secret).toBeUndefined()
    expect(redacted.nested.api_key).toBeUndefined()
    expect(redacted.nested.duress_pin_hash).toBeUndefined()

    const pkg = buildFarmerGdprExport(42, { profile: { email: 'anna@example.com', password_hash: 'secret' } })
    expect(pkg.subjectUserId).toBe(42)
    expect(pkg.regulation).toBe('GDPR Art. 15 / Art. 20')
    expect((pkg.categories.profile as Record<string, unknown>).password_hash).toBeUndefined()
    expect(pkg.exportSha256).toHaveLength(64)
  })
})

describe('Wave 4: E2E Action handler verification', () => {
  it('serves /api/openapi.json with ETag and 304 Not Modified on matching If-None-Match', async () => {
    const res1 = await OpenApiAction.handle(makeMockRequest())
    expect(res1.status).toBe(200)
    const etag = res1.headers.get('etag')
    expect(etag).toBeTruthy()
    const payload = await res1.json() as { openapi: string }
    expect(payload.openapi).toBe('3.1.0')

    const res2 = await OpenApiAction.handle(makeMockRequest({ headers: { 'if-none-match': etag! } }))
    expect(res2.status).toBe(304)
  })

  it('evaluates POST /api/agronomy/assess and rejects empty payloads with 422', async () => {
    const bad = await FieldScienceAction.handle(makeMockRequest({ jsonBody: {} }))
    expect(bad.status).toBe(422)

    const ok = await FieldScienceAction.handle(makeMockRequest({
      jsonBody: {
        frost: { airTempAt1_5mC: -0.2, inversionTempAt15mC: 2.8, dewPointC: -1.5, windSpeedMs: 0.5, cloudCoverOctas: 1 },
        compaction: { rainfallLast72hMm: 30, topsoilMoisturePercent: 39, clayPercent: 32, machineryAxleLoadTonnes: 10 },
      },
    }))
    expect(ok.status).toBe(200)
    const body = await ok.json() as { ok: boolean, data: { frost: { risk: string }, compaction: { heavyTractorSafe: boolean } } }
    expect(body.ok).toBe(true)
    expect(body.data.frost.risk).toBe('critical_launch_mixing')
    expect(body.data.compaction.heavyTractorSafe).toBe(false)
  })

  it('serves /api/health/metrics in OpenMetrics text and JSON formats with recorded job heartbeats', async () => {
    recordScheduledJobHeartbeat('PurgeExpiredSecurityClips', 'ok', '0 purged')
    const textRes = await HealthMetricsAction.handle(makeMockRequest())
    expect(textRes.status).toBe(200)
    const text = await textRes.text()
    expect(text).toContain('openfarming_uptime_seconds')
    expect(text).toContain('PurgeExpiredSecurityClips')

    const jsonRes = await HealthMetricsAction.handle(makeMockRequest({ query: { format: 'json' } }))
    expect(jsonRes.status).toBe(200)
    const json = await jsonRes.json() as { ok: boolean, jobHeartbeats: Array<{ jobName: string }> }
    expect(json.ok).toBe(true)
    expect(json.jobHeartbeats.some(j => j.jobName === 'PurgeExpiredSecurityClips')).toBe(true)
  })

  it('marks a job stale once it misses twice its schedule, which the last status alone never shows', () => {
    const now = new Date('2026-07-01T12:00:00Z')
    recordScheduledJobHeartbeat('MonitorSecurityHeartbeats', 'ok', 'fine', new Date(now.getTime() - 9 * 60_000))
    recordScheduledJobHeartbeat('PlanHerdMoves', 'ok', 'fine', new Date(now.getTime() - 11 * 60_000))
    const health = new Map(scheduledJobHealth(now).map(job => [job.jobName, job]))
    expect(health.get('MonitorSecurityHeartbeats')).toMatchObject({ status: 'ok', stale: false, ageSeconds: 540 })
    recordScheduledJobHeartbeat('MonitorSecurityHeartbeats', 'ok', 'fine', new Date(now.getTime() - 11 * 60_000))
    expect(scheduledJobHealth(now).find(job => job.jobName === 'MonitorSecurityHeartbeats')).toMatchObject({ status: 'ok', stale: true })
    expect(health.get('PlanHerdMoves')?.stale).toBe(false)
    // Every scheduled job is listed, reported or not.
    for (const name of Object.keys(SCHEDULED_JOB_CADENCE_MS))
      expect(health.has(name), name).toBe(true)
  })

  it('knows the schedule of every job in app/Scheduler.ts', () => {
    const scheduler = readFileSync('app/Scheduler.ts', 'utf8')
    const scheduled = [...scheduler.matchAll(/\.job\('(\w+)'\)/g)].map(match => match[1]!).sort()
    expect(Object.keys(SCHEDULED_JOB_CADENCE_MS).sort()).toEqual(scheduled)
  })

  it('serves signed demo ISOXML prescription in JSON and raw TASKDATA.XML formats', async () => {
    const jsonRes = await PrescriptionIsoxmlAction.handle(makeMockRequest({ params: { fieldId: 'demo' } }))
    expect(jsonRes.status).toBe(200)
    const json = await jsonRes.json() as { ok: boolean, data: { taskDataXml: string, manifest: { taskDataSha256: string } } }
    expect(json.ok).toBe(true)
    expect(json.data.taskDataXml).toContain('<ISO11783_TaskFile')
    expect(json.data.manifest.taskDataSha256).toHaveLength(64)

    const xmlRes = await PrescriptionIsoxmlAction.handle(makeMockRequest({ params: { fieldId: 'demo' }, query: { format: 'xml' } }))
    expect(xmlRes.status).toBe(200)
    expect(xmlRes.headers.get('content-type')).toContain('application/xml')
    expect(await xmlRes.text()).toContain('<ISO11783_TaskFile')
  })

  it('serves Kitzrettung rescue pins in JSON, GPX, and KML formats via KitzrettungShowAction', async () => {
    const created = createKitzrettungLink('https://openfarm.ing', {
      farmId: 1,
      fieldId: 9,
      fieldName: 'Wiese Ost',
      mowStartsAt: new Date(Date.now() + 7_200_000).toISOString(),
      pins: [{ id: 'fawn-1', label: 'Fawn #1', lat: 52.61, lon: 10.07, confidence: 0.93, thermalDeltaC: 11.4 }],
    })

    const jsonRes = await KitzrettungShowAction.handle(makeMockRequest({ params: { token: created.token } }))
    expect(jsonRes.status).toBe(200)

    const gpxRes = await KitzrettungShowAction.handle(makeMockRequest({ params: { token: created.token }, query: { format: 'gpx' } }))
    expect(gpxRes.status).toBe(200)
    expect(gpxRes.headers.get('content-type')).toContain('gpx+xml')
    expect(await gpxRes.text()).toContain('<gpx version="1.1"')

    const kmlRes = await KitzrettungShowAction.handle(makeMockRequest({ params: { token: created.token }, query: { format: 'kml' } }))
    expect(kmlRes.status).toBe(200)
    expect(kmlRes.headers.get('content-type')).toContain('kml+xml')
    expect(await kmlRes.text()).toContain('<Placemark>')
  })
})
