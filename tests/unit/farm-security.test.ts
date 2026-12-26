import { describe, expect, setSystemTime, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { createNativeDesktopAgentHandler } from '../../app/Desktop/local-discovery'
import { isSameOriginRequest } from '../../app/Support/sameOrigin'
import { planNonLethalResponse } from '../../app/Support/security/deterrence'
import { fuseSecurityTriggers } from '../../app/Support/security/fusion'
import { isValidSecurityMode, resolveSecurityMode, SECURITY_MODE_LIST } from '../../app/Support/security/modes'
import { DEFAULT_SECURITY_SCENARIO, SECURITY_SCENARIOS, securityPlaygroundRun } from '../../app/Support/security/playground'
import {
  buildSecurityEvidenceManifest,
  computeIncidentChainHash,
  computeSecurityRetentionExpiry,
  computeZoneDigest,
  isIncidentEligibleForPurge,
  SECURITY_GENESIS_HASH,
  sha256Hex,
  verifySecurityEvidenceManifest,
  verifySensorIngestSignatureDetailed,
} from '../../app/Support/security/privacy'
import { renderSecurityMap } from '../../app/Support/security/securitymap'
import { normalizeFarmUrl, openExternalUrl } from '../../resources/native/openfarm-client'

describe('farm & property security modes', () => {
  test('exposes all 5 agricultural security presets and resolves fallbacks', () => {
    expect(SECURITY_MODE_LIST).toHaveLength(5)
    expect(isValidSecurityMode('lambing_calving')).toBe(true)
    expect(isValidSecurityMode('unknown')).toBe(false)
    expect(resolveSecurityMode('invalid').id).toBe('night_armed')
    expect(resolveSecurityMode('lambing_calving').quietMaternityDeterrence).toBe(true)
    expect(resolveSecurityMode('working_day').suppressYardMotion).toBe(true)
    expect(resolveSecurityMode('working_day').criticalAssetsAlwaysArmed).toBe(true)
  })
})

describe('multi-sensor fusion engine', () => {
  const readyCompliance = {
    soraPermitValid: true,
    nightStrobeVerified: true,
    gdprSignageVerified: true,
    privacyMaskDigestValid: true,
  }
  const calmNight = { windSpeedMs: 4, rainMmH: 0, visibilityM: 5000, localHour: 2 }

  test('suppresses authorized scheduled milk tanker via active delivery pass', () => {
    const decision = fuseSecurityTriggers({
      mode: 'night_armed',
      weather: calmNight,
      compliance: readyCompliance,
      now: new Date('2026-12-17T04:45:00.000Z'),
      signals: [
        { sensorName: 'North gate', kind: 'gate_contact', zoneLabel: 'North gate', subject: 'vehicle', confidence: 0.96, matchedIdentifier: 'DAIRY-PASS-0445' },
      ],
      presences: [
        {
          label: 'Molkerei tanker',
          kind: 'delivery_pass',
          identifier: 'DAIRY-PASS-0445',
          gateScope: 'North gate',
          validFrom: '2026-12-17T04:00:00.000Z',
          validUntil: '2026-12-17T05:30:00.000Z',
        },
      ],
    })
    expect(decision.suppressed).toBe(true)
    expect(decision.verificationPlatform).toBe('none')
    expect(decision.escalationTier).toBe(1)
    expect(decision.suppressionReason).toContain('Molkerei tanker')
  })

  test('protects farm guardian dog collar and never triggers deterrence on dog alone', () => {
    const decision = fuseSecurityTriggers({
      mode: 'lambing_calving',
      weather: calmNight,
      compliance: readyCompliance,
      signals: [
        { sensorName: 'Kangal collar #1', kind: 'guardian_collar', zoneLabel: 'Lambing paddock', subject: 'guardian_dog', confidence: 0.94, matchedIdentifier: 'HSH-01' },
      ],
      presences: [
        { label: 'Boz (Kangal)', kind: 'guardian_dog', identifier: 'HSH-01', gateScope: 'All gates' },
      ],
    })
    expect(decision.suppressed).toBe(true)
    expect(decision.verificationPlatform).toBe('none')
    expect(decision.suppressionReason?.toLowerCase()).toContain('guardian dog')
  })

  test('corroborates multi-sensor diesel theft and escalates to Tier 3', () => {
    const decision = fuseSecurityTriggers({
      mode: 'night_armed',
      weather: calmNight,
      compliance: readyCompliance,
      signals: [
        { sensorName: 'Gate', kind: 'gate_contact', zoneLabel: 'Fuel bay', subject: 'unknown_vehicle', confidence: 0.9 },
        { sensorName: 'Fuel tank', kind: 'fuel_ultrasonic', zoneLabel: 'Fuel bay', subject: 'diesel_siphon', confidence: 0.97, readingValue: -18, readingUnit: 'L/min' },
      ],
      presences: [],
    })
    expect(decision.suppressed).toBe(false)
    expect(decision.threatKind).toBe('theft_fuel')
    expect(decision.escalationTier).toBe(3)
    expect(decision.fusedConfidence).toBeGreaterThan(0.95)
    expect(decision.verificationPlatform).toBe('dual_air_ground')
  })

  test('falls back to OFR-1 rover in dense fog when drone is grounded', () => {
    const decision = fuseSecurityTriggers({
      mode: 'night_armed',
      weather: { windSpeedMs: 2, rainMmH: 0, visibilityM: 80, localHour: 1 },
      compliance: readyCompliance,
      signals: [
        { sensorName: 'RTK tag', kind: 'rtk_tamper', zoneLabel: 'Machinery shed', subject: 'rtk_tamper', confidence: 0.96, indoorOrCovered: true },
        { sensorName: 'Radar', kind: 'seismic_radar', zoneLabel: 'Machinery shed', subject: 'human', confidence: 0.9, indoorOrCovered: true },
      ],
      presences: [],
    })
    expect(decision.suppressed).toBe(false)
    expect(decision.verificationPlatform).toBe('ofr1_rover')
    expect(decision.platformReason.toLowerCase()).toContain('ofr-1')
  })

  test('dispatches dual air+ground for covered hay-barn fire hotspot', () => {
    const decision = fuseSecurityTriggers({
      mode: 'night_armed',
      weather: calmNight,
      compliance: readyCompliance,
      signals: [
        { sensorName: 'Barn thermal', kind: 'fire_thermal', zoneLabel: 'East hay barn', subject: 'hay_hotspot', confidence: 0.98, readingValue: 74, readingUnit: 'C', indoorOrCovered: true },
      ],
      presences: [],
    })
    expect(decision.threatKind).toBe('fire_hotspot')
    expect(decision.severity).toBe('critical')
    expect(decision.verificationPlatform).toBe('dual_air_ground')
  })

  test('holds aerial launch on RF/GNSS jamming sabotage and raises Critical alert', () => {
    const decision = fuseSecurityTriggers({
      mode: 'away_holiday',
      weather: calmNight,
      compliance: readyCompliance,
      signals: [
        { sensorName: 'UPS', kind: 'ups_power', zoneLabel: 'Main dock', subject: 'mains_power_loss', confidence: 0.99 },
        { sensorName: 'Watchdog', kind: 'dock_tamper', zoneLabel: 'Main dock', subject: 'rf_jamming', confidence: 0.95 },
      ],
      presences: [],
    })
    expect(decision.threatKind).toBe('jamming')
    expect(decision.severity).toBe('critical')
    expect(decision.verificationPlatform).toBe('fixed_only')
  })

  test('blocks aerial launch when SORA night permit is missing and falls back to OFR-1', () => {
    const decision = fuseSecurityTriggers({
      mode: 'night_armed',
      weather: calmNight,
      compliance: { soraPermitValid: false, nightStrobeVerified: true, gdprSignageVerified: true, privacyMaskDigestValid: true },
      signals: [
        { sensorName: 'Gate', kind: 'gate_contact', zoneLabel: 'Yard', subject: 'human', confidence: 0.95 },
        { sensorName: 'Thermal', kind: 'thermal_camera', zoneLabel: 'Yard', subject: 'human', confidence: 0.95 },
      ],
      presences: [],
    })
    expect(decision.verificationPlatform).toBe('ofr1_rover')
    expect(decision.advisories.some(a => a.toLowerCase().includes('sora'))).toBe(true)
  })
})

describe('non-lethal deterrence & standoff safety', () => {
  test('locks human encounters to observation-only standoff (GewO §34a)', () => {
    const plan = planNonLethalResponse({
      species: 'human',
      localHour: 2,
      humanStandoffM: 10,
      humanStandoffAglM: 15,
    })
    expect(plan.observationOnly).toBe(true)
    expect(plan.pursuitAllowed).toBe(false)
    expect(plan.selectedCue).toBe('standoff_observation_only')
    expect(plan.minHorizontalStandoffM).toBeGreaterThanOrEqual(30)
    expect(plan.altitudeAglM).toBeGreaterThanOrEqual(35)
    expect(plan.maxSpeakerSplDb).toBe(0)
    expect(plan.spotlightAllowed).toBe(false)
  })

  test('blocks active wolf deterrence without written regional permit', () => {
    const plan = planNonLethalResponse({
      species: 'wolf',
      localHour: 23,
      protectedRules: [{ species: 'wolf', strictlyProtected: true, writtenPermitGranted: false }],
    })
    expect(plan.observationOnly).toBe(true)
    expect(plan.selectedCue).toBe('standoff_observation_only')
    expect(plan.blockedReason).toBeTruthy()
  })

  test('keeps the breeding season by the month on the farm', () => {
    const protectedRules = [{ species: 'badger' as const, strictlyProtected: false, writtenPermitGranted: true, breedingSeasonStartMonth: 4, breedingSeasonEndMonth: 6 }]
    try {
      // 22:30 UTC on 31 March is already 1 April in Berlin.
      setSystemTime(new Date('2026-03-31T22:30:00Z'))
      expect(planNonLethalResponse({ species: 'badger', localHour: 0, protectedRules }).blockedReason).toMatch(/Breeding-season/)
      setSystemTime(new Date('2026-03-31T21:30:00Z'))
      expect(planNonLethalResponse({ species: 'badger', localHour: 23, protectedRules }).blockedReason).toBeUndefined()
    }
    finally {
      setSystemTime()
    }
  })

  test('observes only while the holding has paused active deterrence', () => {
    const active = planNonLethalResponse({ species: 'wild_boar', localHour: 14 })
    expect(active.observationOnly).toBe(false)
    const paused = planNonLethalResponse({ species: 'wild_boar', localHour: 14, activeDeterrencePaused: true })
    expect(paused.observationOnly).toBe(true)
    expect(paused.selectedCue).toBe('standoff_observation_only')
    expect(paused.maxSpeakerSplDb).toBe(0)
    expect(paused.spotlightAllowed).toBe(false)
  })

  test('rotates cues and bearings for anti-habituation and shapes acoustics away from neighbours at night', () => {
    const plan = planNonLethalResponse({
      species: 'wild_boar',
      localHour: 1,
      windSpeedMs: 4,
      windTowardDeg: 115,
      quietZones: [{ label: 'East neighbour', bearingDeg: 115, halfWidthDeg: 35, distanceM: 250 }],
      history: [{ species: 'wild_boar', cue: 'modulated_spotlight_sweep', approachBearingDeg: 210, departureSeconds: 30, departed: true }],
    })
    expect(plan.observationOnly).toBe(false)
    expect(plan.selectedCue).not.toBe('modulated_spotlight_sweep')
    expect(plan.approachBearingDeg).not.toBe(210)
    expect(plan.maxSpeakerSplDb).toBeLessThanOrEqual(62)
  })

  test('mutes acoustic deterrence during lambing/calving mode', () => {
    const plan = planNonLethalResponse({
      species: 'fox',
      quietMaternityMode: true,
      localHour: 23,
    })
    expect(plan.maxSpeakerSplDb).toBe(0)
    expect(plan.selectedCue).not.toBe('directional_bioacoustic')
  })
})

describe('GDPR privacy, chain-of-custody & edge ingest HMAC', () => {
  test('verifies retention TTL and Legal Hold purge exemption', () => {
    const created = new Date('2026-12-10T00:00:00.000Z')
    const expires = computeSecurityRetentionExpiry(created, 72)
    expect(isIncidentEligibleForPurge({ retention_expires_at: expires, legal_hold: false, purged_at: null }, new Date('2026-12-14T00:00:00.000Z'))).toBe(true)
    expect(isIncidentEligibleForPurge({ retention_expires_at: expires, legal_hold: true, purged_at: null }, new Date('2026-12-14T00:00:00.000Z'))).toBe(false)
  })

  test('builds and verifies signed evidence manifest and detects tampering', () => {
    const manifest = buildSecurityEvidenceManifest(
      [{ path: 'triggers.json', sha256: sha256Hex('{}'), byteLength: 2, contentType: 'application/json' }],
      { incidentId: 42 },
      { signingSecret: 'test-secret-key', now: new Date('2026-12-17T00:00:00.000Z') },
    )
    expect(verifySecurityEvidenceManifest(manifest, 'test-secret-key')).toBe(true)
    expect(verifySecurityEvidenceManifest({ ...manifest, metadata: { incidentId: 99 } }, 'test-secret-key')).toBe(false)
    const h1 = computeIncidentChainHash(SECURITY_GENESIS_HASH, { id: 1 }, '2026-12-17T00:00:00.000Z')
    const h2 = computeIncidentChainHash(h1, { id: 2 }, '2026-12-17T00:01:00.000Z')
    expect(h1).toHaveLength(64)
    expect(h2).not.toBe(h1)
  })

  test('verifies edge sensor HMAC-SHA256 signature and rejects stale timestamps', () => {
    const now = new Date('2026-12-17T12:00:00.000Z')
    const ts = Math.floor(now.getTime() / 1000)
    const rawBody = '{"farm_id":1,"signals":[]}'
    const secret = 'edge-hub-secret'
    const sig = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex')
    expect(verifySensorIngestSignatureDetailed({ rawBody, timestampHeader: String(ts), signatureHeader: `sha256=${sig}`, secret, now }).valid).toBe(true)
    expect(verifySensorIngestSignatureDetailed({ rawBody, timestampHeader: String(ts - 600), signatureHeader: sig, secret, now }).valid).toBe(false)
    expect(verifySensorIngestSignatureDetailed({ rawBody: `${rawBody} `, timestampHeader: String(ts), signatureHeader: sig, secret, now }).valid).toBe(false)
  })

  test('computes a deterministic zone digest', () => {
    const d1 = computeZoneDigest({ propertyBoundary: [[0, 0], [1, 1]], privacyMasks: [{ label: 'Road', kind: 'public_road', ring: [[0, 0]] }], quietZones: [] })
    const d2 = computeZoneDigest({ propertyBoundary: [[0, 0], [1, 1]], privacyMasks: [{ label: 'Road', kind: 'public_road', ring: [[0, 0]] }], quietZones: [] })
    expect(d1).toBe(d2)
  })
})

describe('deterministic security playground & tactical SVG map', () => {
  test('runs every scenario cleanly with valid compliance and SVG output', () => {
    expect(SECURITY_SCENARIOS.length).toBeGreaterThanOrEqual(7)
    expect(securityPlaygroundRun(DEFAULT_SECURITY_SCENARIO)).not.toBeNull()
    expect(securityPlaygroundRun('non-existent')).toBeNull()

    for (const item of SECURITY_SCENARIOS) {
      const run = securityPlaygroundRun(item.slug)
      expect(run).not.toBeNull()
      expect(run!.mapSvg).toContain('<svg')
      expect(run!.zoneDigestSha256).toHaveLength(64)
      expect(run!.evidenceManifest.manifestSha256).toHaveLength(64)
      expect(run!.scenario.brief).not.toContain('\u2014')
      expect(run!.scenario.brief).not.toContain('\u2013')
    }
  })

  test('escapes XML special characters in security map labels', () => {
    const svg = renderSecurityMap({
      id: 'xss"test',
      title: 'Title <script>alert(1)</script>',
      propertyBoundary: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
      privacyMasks: [{ label: '<img onerror=1>', kind: 'public_road', ring: [[0, 0], [1, 0], [1, 0.1], [0, 0.1]] }],
      points: [{ x: 0.5, y: 0.5, label: '<b>Gate</b>', kind: 'trigger' }],
    })
    expect(svg).not.toContain('<script>')
    expect(svg).not.toContain('<img')
    expect(svg).not.toContain('<b>')
  })
})

describe('application security regression checks', () => {
  test('sameOrigin rejects cross-site Sec-Fetch-Site and cookie-bearing Originless requests', () => {
    const crossSite = new Request('https://openfarm.ing/api/security/mode', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site', 'origin': 'https://evil.example' },
    })
    expect(isSameOriginRequest(crossSite)).toBe(false)

    const cookieNoOrigin = new Request('https://openfarm.ing/api/security/mode', {
      method: 'POST',
      headers: { cookie: 'openfarming_session=abc', 'sec-fetch-site': 'none' },
    })
    expect(isSameOriginRequest(cookieNoOrigin)).toBe(false)

    const sameOriginFetch = new Request('https://openfarm.ing/api/security/mode', {
      method: 'POST',
      headers: { cookie: 'openfarming_session=abc', 'sec-fetch-site': 'same-origin' },
    })
    expect(isSameOriginRequest(sameOriginFetch)).toBe(true)
  })

  test('desktop local-discovery rejects Origin: null, foreign Host, and out-of-home scanRoots', async () => {
    const handler = createNativeDesktopAgentHandler({
      service: 'openfarming',
      defaultUrl: 'https://openfarm.ing',
      defaultName: 'Open Farming',
      urlKeys: ['OPENFARM_URL'],
      tokenKeys: ['OPENFARM_API_TOKEN'],
    })

    const nullOrigin = await handler(new Request('http://127.0.0.1:4318/__desktop/health', {
      headers: { host: '127.0.0.1:4318', origin: 'null' },
    }))
    expect(nullOrigin?.status).toBe(403)

    const rebindHost = await handler(new Request('http://127.0.0.1:4318/__desktop/health', {
      headers: { host: 'evil.example:4318' },
    }))
    expect(rebindHost?.status).toBe(403)

    const outOfHome = await handler(new Request('http://127.0.0.1:4318/__desktop/settings', {
      method: 'POST',
      headers: { host: '127.0.0.1:4318', 'content-type': 'application/json' },
      body: JSON.stringify({ scanRoots: ['/etc'] }),
    }))
    expect(outOfHome?.status).toBe(400)
  })

  test('native client upgrades remote farm URLs to HTTPS and rejects javascript: links', () => {
    expect(normalizeFarmUrl('https://openfarm.ing/dashboard')).toBe('https://openfarm.ing')
    expect(normalizeFarmUrl('http://localhost:3000/dashboard')).toBe('http://localhost:3000')
    expect(normalizeFarmUrl('http://openfarm.ing')).toBe('https://openfarm.ing')

    const opened: string[] = []
    const prevCraft = (globalThis as Record<string, any>).craft
    ;(globalThis as Record<string, any>).craft = { shell: { openExternal: (u: string) => opened.push(u) } }
    try {
      openExternalUrl('javascript:alert(1)')
      openExternalUrl('file:///etc/passwd')
      openExternalUrl('https://openfarm.ing/dashboard/security')
      expect(opened).toEqual(['https://openfarm.ing/dashboard/security'])
    }
    finally {
      ;(globalThis as Record<string, any>).craft = prevCraft
    }
  })
})
