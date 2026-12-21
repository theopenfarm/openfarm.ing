import { computeGeodesicHectares } from '../../app/Support/geospatial/parcel-import'
import { describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { isInTransaction } from '@stacksjs/database'
import { dispatch, listen, off } from '@stacksjs/events'
import { isCapabilityInSeason } from '../../app/Jobs/ScheduleCapabilityFlights'
import { generateSignedIsoxmlBundle } from '../../app/Support/agronomy/isoxml'
import { validateAgronomicSafetyClamps, verifyIsoxmlPrescription } from '../../app/Support/agronomy/prescriptions'
import { calculateAgronomicRoi, computeSustainabilityLedger, evaluateWeatherWindow } from '../../app/Support/agronomy/sustainability'
import { requestedFarmIdFromUrl } from '../../app/Support/dashboard'
import {
  getScheduledJobHeartbeats,
  jsonWithEtag,
  readIdempotencyKey,
  recordScheduledJobHeartbeat,
  runWithIdempotency,
  signOutboundAlertWebhook,
} from '../../app/Support/notifications/dispatcher'
import { planNonLethalResponse } from '../../app/Support/security/deterrence'
import { fuseSecurityTriggers } from '../../app/Support/security/fusion'
import { auditSecurityExpiries, buildInsurerRiskCertificate } from '../../app/Support/security/insurance'
import { parseSecurityPlaygroundOverrides, securityPlaygroundRun } from '../../app/Support/security/playground'
import { computeSecurityRetentionExpiry, isIncidentEligibleForPurge, sha256Hex } from '../../app/Support/security/privacy'
import { runSecurityReadinessDrill } from '../../app/Support/security/resilience'
import { confirmFawnRescued, createKitzrettungLink, revokeKitzrettungLink, verifyKitzrettungToken } from '../../app/Support/wildlife/kitzrettung'

describe('ISO 11783-10 TASKDATA.XML & GeoJSON signed prescription generator', () => {
  test('generates valid XML, GeoJSON, and verifiable Ed25519 manifest while blocking illegal rates', () => {
    const strip = (a: number, b: number): [number, number][] => [[a, 48], [b, 48], [b, 48.005], [a, 48.005]]
    const ok = generateSignedIsoxmlBundle({
      nitrogenFraction: 0.27,
      fieldBoundary: strip(12, 12.004),
      fieldHectares: computeGeodesicHectares(strip(12, 12.004)),
      farmId: 7,
      farmName: 'Gut "Lindenbach" & Co',
      fieldId: 12,
      fieldName: 'Nordfeld <4>',
      crop: 'Winter wheat',
      productKind: 'nitrogen_fertiliser',
      productName: 'KAS 27%',
      seasonNitrogenAppliedKgHa: 40,
      nitrogenRequirementKgHa: 180,
      zones: [
        { zoneId: 'z1', ratePerHa: 75, unit: 'kg_n_ha', waterwayDistanceM: 18, polygon: strip(12, 12.003), areaHa: computeGeodesicHectares(strip(12, 12.003)) },
        { zoneId: 'z2', ratePerHa: 0, unit: 'kg_n_ha', waterwayDistanceM: 2, polygon: strip(12.003, 12.004), areaHa: computeGeodesicHectares(strip(12.003, 12.004)) },
      ],
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.taskDataXml).toContain('<ISO11783_TaskFile')
      expect(ok.taskDataXml).toContain('Nordfeld &lt;4&gt;')
      expect(ok.taskDataXml).toContain('Gut &quot;Lindenbach&quot; &amp; Co')
      expect(ok.geoJson.type).toBe('FeatureCollection')
      expect(ok.publicKeyPem).toBeTruthy()
      expect(verifyIsoxmlPrescription(ok.taskDataXml, ok.manifest, ok.publicKeyPem!).valid).toBe(true)
      expect(verifyIsoxmlPrescription(`${ok.taskDataXml} `, ok.manifest, ok.publicKeyPem!).valid).toBe(false)
    }

    const blocked = generateSignedIsoxmlBundle({
      farmId: 7,
      farmName: 'Gut Lindenbach',
      fieldId: 12,
      fieldName: 'Nordfeld',
      crop: 'Winter wheat',
      productKind: 'nitrogen_fertiliser',
      productName: 'KAS 27%',
      seasonNitrogenAppliedKgHa: 120,
      nitrogenRequirementKgHa: 180,
      zones: [{ zoneId: 'z1', ratePerHa: 90, unit: 'kg_n_ha', waterwayDistanceM: 1 }],
    })
    expect(blocked.ok).toBe(false)
  })
})

describe('Sustainability ledger, Agronomic ROI & weather window planner', () => {
  test('computes input savings, CO2e avoidance, GAP eligibility, ROI payback, and weather windows', () => {
    const ledger = computeSustainabilityLedger({
      farmName: 'Hofgut Lindenbach',
      totalHectares: 120,
      scoutedHectares: 100,
      treatedHectares: 22,
      detectionsTotal: 98,
      detectionsTreated: 98,
      seasonNitrogenKgHa: 118,
      nitrogenRequirementKgHa: 160,
    })
    expect(ledger.unsprayedSharePercent).toBe(78)
    expect(ledger.herbicideSavedLitres).toBeGreaterThan(180)
    expect(ledger.inputCostSavedEur).toBeGreaterThan(5000)
    expect(ledger.duengeverordnungCompliant).toBe(true)
    expect(ledger.gapEcoSchemeEligible).toBe(true)
    expect(ledger.csvRows).toContain('herbicide_saved')

    const roi = calculateAgronomicRoi({ hectares: 350, annualInputSpendEurHa: 150 })
    expect(roi.annualInputSavingsEur).toBeGreaterThan(20_000)
    expect(roi.ownedDockPaybackMonths).toBeLessThan(18)
    expect(roi.recommendedTier).toBe('owned_dock_fleet')

    const calm = evaluateWeatherWindow({
      windSpeedMs: 3.5,
      gustSpeedMs: 5.0,
      rainMmH: 0,
      temperatureC: 16,
      humidityPercent: 55,
      dewPointC: 8,
      visibilityM: 6000,
    })
    expect(calm.scoutingPermitted).toBe(true)
    expect(calm.herdingPermitted).toBe(true)
    expect(calm.sprayingPermitted).toBe(true)

    const inversion = evaluateWeatherWindow({
      windSpeedMs: 2.0,
      gustSpeedMs: 3.0,
      rainMmH: 0,
      temperatureC: 18,
      humidityPercent: 60,
      dewPointC: 12,
      visibilityM: 5000,
      inversionPresent: true,
    })
    expect(inversion.sprayingPermitted).toBe(false)
  })
})

describe('Kitzrettung expiring volunteer rescue links', () => {
  test('shares finds, takes the first rescue mark, and ends on expiry or revocation', () => {
    const now = new Date('2026-05-20T04:00:00.000Z')
    const created = createKitzrettungLink('https://openfarm.ing', {
      farmId: 1,
      fieldId: 4,
      fieldName: 'Wiese Ost',
      mowStartsAt: '2026-05-20T07:00:00.000Z',
      pins: [
        { id: 'fawn-1', label: 'Fawn near north hedge', lat: 52.621, lon: 10.081, confidence: 0.95, thermalDeltaC: 12.4 },
      ],
      ttlSeconds: 7200,
      now,
    })

    expect(created.url).toStartWith('https://openfarm.ing/rescue/1.')
    const valid = verifyKitzrettungToken(created.token, new Date('2026-05-20T05:00:00.000Z'))
    expect(valid.valid && valid.session.pins[0]?.rescued).toBe(false)

    const confirmed = confirmFawnRescued(created.token, 'fawn-1', 'Lukas (Jäger)', new Date('2026-05-20T05:15:00.000Z'))
    expect(confirmed.ok && confirmed.session.pins[0]?.rescuedBy).toBe('Lukas (Jäger)')
    // A second volunteer's mark does not overwrite the first.
    const second = confirmFawnRescued(created.token, 'fawn-1', 'Anna', new Date('2026-05-20T05:16:00.000Z'))
    expect(second).toEqual({ ok: false, reason: 'already_rescued' })

    expect(verifyKitzrettungToken(`${created.token}x`, now).valid).toBe(false)
    expect(verifyKitzrettungToken(created.token, new Date('2026-05-20T09:00:00.000Z')).valid).toBe(false)

    // No finds, no link: a rescue page never shows an example position.
    expect(() => createKitzrettungLink('https://openfarm.ing', { farmId: 1, fieldId: 4, fieldName: 'Wiese Ost', pins: [] })).toThrow(RangeError)
    expect(() => createKitzrettungLink('https://openfarm.ing', { farmId: 1, fieldId: 4, fieldName: 'Wiese Ost', pins: [{ lat: Number.NaN, lon: 10 }] })).toThrow(RangeError)

    const revocable = createKitzrettungLink('https://openfarm.ing', { farmId: 1, fieldId: 4, fieldName: 'Wiese Ost', pins: [{ lat: 52.6, lon: 10.1 }] })
    expect(verifyKitzrettungToken(revocable.token).valid).toBe(true)
    expect(revokeKitzrettungLink(1, revocable.session.id)).toBe(true)
    expect(verifyKitzrettungToken(revocable.token).valid).toBe(false)
  })
})

describe('Operational resilience, Insurer Risk Certificate, What-If Playground & Multi-Holding', () => {
  test('builds Insurer Risk Certificate and audits SORA/battery expiries', () => {
    const now = new Date('2026-12-17T12:00:00.000Z')
    const overview: any = {
      mode: 'night_armed',
      zone: { zoneDigestSha256: sha256Hex('zone') },
      sensors: [
        { name: 'UPS', kind: 'ups_power', status: 'online', batteryPercent: 95 },
        { name: 'RTK tag', kind: 'rtk_tamper', status: 'online', batteryPercent: 18 },
        { name: 'Hay thermal', kind: 'fire_thermal', status: 'online', batteryPercent: 100 },
      ],
      permit: {
        soraExpiresAt: '2026-12-22T00:00:00.000Z',
        soraValid: true,
        nightStrobeVerified: true,
        gdprSignageVerifiedAt: '2026-10-01T00:00:00.000Z',
      },
    }
    const drill = runSecurityReadinessDrill({
      upsBatteryPercent: 95,
      secondarySimHealthy: true,
      outOfBandLorawanHealthy: true,
      fenceVoltageKv: 6.5,
      privacyMaskDigestValid: true,
      soraExpiresAt: '2027-06-01T00:00:00.000Z',
      gdprSignageVerified: true,
      tpmAttestationValid: true,
      otaSignatureValid: true,
      now,
    })
    const cert = buildInsurerRiskCertificate('Hofgut Lindenbach', overview, drill, now)
    expect(cert.riskMitigationScore).toBe(100)
    expect(cert.tier).toBe('platinum_protected')
    expect(cert.certificateSha256).toHaveLength(64)

    const warnings = auditSecurityExpiries(overview, now)
    expect(warnings.some(w => w.kind === 'sora_permit' && w.severity === 'critical')).toBe(true)
    expect(warnings.some(w => w.kind === 'sensor_battery')).toBe(true)
  })

  test('runs event listeners after an idempotent operation commits, and never for one that rolls back', async () => {
    const seen: string[] = []
    // A listener that ran inside the operation would find its transaction still open.
    const listener = (payload: unknown) => {
      seen.push(`${String((payload as { key?: unknown })?.key)}:${isInTransaction() ? 'inside' : 'after-commit'}`)
    }
    // Keys of their own each run: the test database keeps receipts between runs.
    const run = randomUUID()
    listen('test:idem-commit' as never, listener as never)
    try {
      await runWithIdempotency({
        scope: 'test:idem-events',
        owner: { userId: 1 },
        key: `${run}-ok`,
        payload: { a: 1 },
        execute: async () => {
          dispatch('test:idem-commit' as never, { key: 'ok' } as never)
          return Response.json({ created: true }, { status: 201 })
        },
      })
      const refused = await runWithIdempotency({
        scope: 'test:idem-events',
        owner: { userId: 1 },
        key: `${run}-refused`,
        payload: { a: 2 },
        execute: async () => {
          dispatch('test:idem-commit' as never, { key: 'rolled-back' } as never)
          return Response.json({ ok: false }, { status: 503 })
        },
      })
      expect(refused.status).toBe(503)
      await Bun.sleep(10)
      expect(seen).toEqual(['ok:after-commit'])
    }
    finally {
      off('test:idem-commit' as never, listener as never)
    }
  })

  test('verifies Idempotency-Key replay/409, ETag 304, job heartbeats, SSRF webhook check, seasonal windows & What-If Lab', async () => {
    let executions = 0
    const r1 = await runWithIdempotency({
      scope: 'test:idem',
      owner: { userId: 1 },
      key: 'idem-key-0001',
      payload: { a: 1 },
      execute: async () => {
        executions++
        return Response.json({ created: true }, { status: 201 })
      },
    })
    const r2 = await runWithIdempotency({
      scope: 'test:idem',
      owner: { userId: 1 },
      key: 'idem-key-0001',
      payload: { a: 1 },
      execute: async () => {
        executions++
        return Response.json({ created: false }, { status: 201 })
      },
    })
    const rConflict = await runWithIdempotency({
      scope: 'test:idem',
      owner: { userId: 1 },
      key: 'idem-key-0001',
      payload: { a: 2 },
      execute: async () => Response.json({ ok: true }),
    })
    expect(r1.status).toBe(201)
    expect(r2.headers.get('x-idempotent-replayed')).toBe('true')
    expect(executions).toBe(1)
    expect(rConflict.status).toBe(409)
    expect(readIdempotencyKey(new Request('https://x.test', { headers: { 'Idempotency-Key': 'valid-key-99' } }))).toBe('valid-key-99')

    const res200 = jsonWithEtag(new Request('https://openfarm.ing/api/features'), { count: 21 })
    const etag = res200.headers.get('etag')!
    const res304 = jsonWithEtag(new Request('https://openfarm.ing/api/features', { headers: { 'if-none-match': etag } }), { count: 21 })
    expect(res304.status).toBe(304)

    recordScheduledJobHeartbeat('PurgeExpiredSecurityClips', 'ok')
    expect(getScheduledJobHeartbeats().some(h => h.jobName === 'PurgeExpiredSecurityClips')).toBe(true)

    expect(signOutboundAlertWebhook('http://127.0.0.1:9000/hook', 'secret', { a: 1 }).safe).toBe(false)
    expect(signOutboundAlertWebhook('https://nsl.example.de/webhook', 'secret', { a: 1 }).safe).toBe(true)

    expect(isCapabilityInSeason('wildlife-rescue', new Date('2026-05-15T00:00:00Z'))).toBe(true)
    expect(isCapabilityInSeason('wildlife-rescue', new Date('2026-12-15T00:00:00Z'))).toBe(false)
    expect(requestedFarmIdFromUrl('https://openfarm.ing/dashboard?farm=42')).toBe(42)

    const overrides = parseSecurityPlaygroundOverrides({ weather: 'fog', sora: '0', mode: 'away_holiday' })
    const run = securityPlaygroundRun('yard-intruder-diesel', overrides)
    expect(run?.customized).toBe(true)
    expect(run?.decision.verificationPlatform).toBe('ofr1_rover')
    expect(run?.tour.stops).toHaveLength(4)
  })
})

describe('Property-based safety invariants (fuzz trials)', () => {
  test('never violates GewO human standoff, GDPR Legal Hold, guardian dog protection, or Düngeverordnung N caps across 100 randomized inputs', () => {
    let seed = 1337
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0xFFFFFFFF
    }

    for (let i = 0; i < 100; i++) {
      // 1. Human encounters ALWAYS stay observation-only, >= 30m, 0 dB
      const humanPlan = planNonLethalResponse({
        species: 'human',
        localHour: Math.floor(nextRand() * 24),
        humanStandoffM: Math.floor(nextRand() * 50),
        humanStandoffAglM: Math.floor(nextRand() * 50),
        windSpeedMs: nextRand() * 20,
      })
      expect(humanPlan.observationOnly).toBe(true)
      expect(humanPlan.pursuitAllowed).toBe(false)
      expect(humanPlan.maxSpeakerSplDb).toBe(0)
      expect(humanPlan.minHorizontalStandoffM).toBeGreaterThanOrEqual(30)
      expect(humanPlan.altitudeAglM).toBeGreaterThanOrEqual(35)

      // 2. Legal Hold NEVER purges regardless of far-future clock
      const exp = computeSecurityRetentionExpiry(new Date('2026-01-01T00:00:00Z'), 1 + Math.floor(nextRand() * 240))
      const farFuture = new Date(Date.UTC(2030 + Math.floor(nextRand() * 10), 0, 1))
      expect(isIncidentEligibleForPurge({ retention_expires_at: exp, legal_hold: true, purged_at: null }, farFuture)).toBe(false)

      // 3. Guardian dog collar alone NEVER triggers launch
      const dog = fuseSecurityTriggers({
        mode: 'night_armed',
        signals: [{ sensorName: 'Collar', kind: 'guardian_collar', zoneLabel: 'Pasture', subject: 'guardian_dog', confidence: 0.5 + nextRand() * 0.5, matchedIdentifier: `HSH-${i}` }],
        presences: [{ label: `Dog ${i}`, kind: 'guardian_dog', identifier: `HSH-${i}` }],
      })
      expect(dog.suppressed).toBe(true)
      expect(dog.verificationPlatform).toBe('none')

      // 4. Excessive nitrogen over Düngeverordnung cap NEVER passes
      const redZone = nextRand() > 0.5
      const cap = redZone ? 136 : 170
      const already = Math.floor(nextRand() * 100)
      const overRate = Math.max(1, cap - already + 1 + Math.floor(nextRand() * 50))
      const verdict = validateAgronomicSafetyClamps({
        farmId: 1,
        fieldId: 1,
        productKind: 'nitrogen_fertiliser',
        productName: 'KAS',
        deliveryMode: 'tractor_isobus',
        seasonNitrogenAppliedKgHa: already,
        zones: [{ zoneId: 'z', ratePerHa: overRate, unit: 'kg_n_ha', waterwayDistanceM: 20, nitrateVulnerableZone: redZone }],
      })
      expect(verdict.allowed).toBe(false)
    }
  })
})
