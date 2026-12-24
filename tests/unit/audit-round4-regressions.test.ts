import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluateColdChainReefer } from '../../app/Support/agronomy/cold-chain-reefer'
import { buildEudrAndCarbonDds } from '../../app/Support/agronomy/eudr-carbon'
import { evaluateSoilCompaction } from '../../app/Support/agronomy/soil-compaction'
import { hasHoldingScopePermission } from '../../app/Support/dashboard'
import { evaluateRoadTransportStvzo } from '../../app/Support/fleet/road-transport-stvzo'
import { evaluateTractorBallast } from '../../app/Support/fleet/tractor-ballast'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { buildHoldingCalendarIcs, buildOpenApi31Spec } from '../../app/Support/interoperability'
import { generateTypeScriptSdkSource } from '../../app/Support/sdk-generator'
import { signEdgeFirmwareManifest, verifyEdgeFirmwarePreTakeoff } from '../../app/Support/security/firmware-guard'
import {
  pseudonymizeFarmIdentifier,
  verifyFarmIdentifierPseudonym,
} from '../../app/Support/security/fpe-attestation'
import { createInclusionProof, verifyInclusionProof } from '../../app/Support/security/merkle-audit'
import { parseAgronomyShareQuery } from '../../resources/functions/agronomy-lab'
import {
  fetchFarmDashboard,
  HttpRejectionError,
  runHerdingAction,
} from '../../resources/native/openfarm-client'

const ROOT = process.cwd()

describe('Round 4 Audit Regressions: Security, Auth, Crypto & RBAC', () => {
  it('pseudonymizes and verifies identifiers with farm isolation (#33)', () => {
    const pseudo = pseudonymizeFarmIdentifier(9401, 'DE0912345678')
    expect(pseudo.length).toBe('DE0912345678'.length)
    expect(pseudo).not.toBe('DE0912345678')
    expect(verifyFarmIdentifierPseudonym(9401, 'DE0912345678', pseudo)).toBe(true)
    expect(verifyFarmIdentifierPseudonym(9401, 'DE0912345679', pseudo)).toBe(false)
    // Cross-holding isolation: different farmId must not verify the same pseudonym.
    expect(verifyFarmIdentifierPseudonym(9402, 'DE0912345678', pseudo)).toBe(false)
  })

  it('prevents mixed-grant privilege escalation in hasHoldingScopePermission (#41)', () => {
    const mixedHolding = {
      accessVia: 'delegated' as const,
      role: 'co_manager' as const,
      allowedFieldIds: null,
      grants: [
        { role: 'contractor' as const, fieldIds: null },
        { role: 'co_manager' as const, fieldIds: [5] },
      ],
    }
    // Field 5 is allowed for co_manager scope, but holding-wide (null) or field 9 must be denied.
    expect(hasHoldingScopePermission(mixedHolding, 'flights:write', 5)).toBe(true)
    expect(hasHoldingScopePermission(mixedHolding, 'flights:write', 9)).toBe(false)
    expect(hasHoldingScopePermission(mixedHolding, 'flights:write', null)).toBe(false)
    // Farm-wide contractor read scope is allowed everywhere.
    expect(hasHoldingScopePermission(mixedHolding, 'fields:read', null)).toBe(true)
  })

  it('produces deterministic verifiable Merkle inclusion proofs for every leaf (#46)', () => {
    const items = ['entry-0', 'entry-1', 'entry-2', 'entry-3', 'entry-4', 'entry-5', 'entry-6']
    for (let i = 0; i < items.length; i++) {
      const proof = createInclusionProof(items, i)
      expect(verifyInclusionProof(items[i]!, proof)).toBe(true)
      expect(verifyInclusionProof('tampered-entry', proof)).toBe(false)
    }
  })

  it('enforces strict SemVer 2.0 ordering in edge firmware pre-takeoff guard (#58)', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()

    const prerelease = signEdgeFirmwareManifest({
      deviceClass: 'OFA-6',
      version: '3.0.0-alpha.1',
      artifactSha256: 'a'.repeat(64),
      sbomSha256: 'c'.repeat(64),
      releasedAt: new Date().toISOString(),
      keyId: 'ofa-6-release-key',
    }, privPem)
    const stable = signEdgeFirmwareManifest({
      deviceClass: 'OFA-6',
      version: '3.0.0',
      artifactSha256: 'b'.repeat(64),
      sbomSha256: 'd'.repeat(64),
      releasedAt: new Date().toISOString(),
      keyId: 'ofa-6-release-key',
    }, privPem)

    // Prerelease 3.0.0-alpha.1 is strictly less than minVersion 3.0.0.
    const blocked = verifyEdgeFirmwarePreTakeoff(prerelease, pubPem, { minVersion: '3.0.0' })
    expect(blocked.takeoffPermitted).toBe(false)

    // Stable 3.0.0 satisfies minVersion 3.0.0.
    const cleared = verifyEdgeFirmwarePreTakeoff(stable, pubPem, { minVersion: '3.0.0' })
    expect(cleared.takeoffPermitted).toBe(true)
  })

  it('refuses creating a scoped API key with an empty scopes list (#66)', () => {
    expect(() => createFarmApiKey({ farmId: 9405, userId: 1, label: 'Empty Scope Key', scopes: [] }))
      .toThrow(/At least one valid API key scope is required/)
  })
})

describe('Round 4 Audit Regressions: Domain Safety & Physics Engines', () => {
  it('models wider tires as lowering contact pressure and higher passes increasing compaction (#77)', () => {
    const narrow = evaluateSoilCompaction({
      soilTexture: 'clay',
      soilMoisturePctFieldCapacity: 78,
      wheelLoadKn: 50,
      tireWidthMm: 420,
      tirePressureBar: 1.6,
      passesCount: 1,
    })
    const wide = evaluateSoilCompaction({
      soilTexture: 'clay',
      soilMoisturePctFieldCapacity: 78,
      wheelLoadKn: 50,
      tireWidthMm: 710,
      tirePressureBar: 1.6,
      passesCount: 1,
    })
    const multiPass = evaluateSoilCompaction({
      soilTexture: 'clay',
      soilMoisturePctFieldCapacity: 78,
      wheelLoadKn: 50,
      tireWidthMm: 710,
      tirePressureBar: 1.6,
      passesCount: 4,
    })

    expect(wide.topsoilContactPressureKpa).toBeLessThan(narrow.topsoilContactPressureKpa)
    expect(multiPass.estimatedYieldPenaltyPct).toBeGreaterThanOrEqual(wide.estimatedYieldPenaltyPct)
    expect(wide.estimatedYieldPenaltyPct).toBeGreaterThanOrEqual(0)
  })

  it('enforces EUDR Art. 9(1)(d) >4 ha polygon requirement for soy/wood while allowing point for cattle (#80)', () => {
    const soyNoPolygon = buildEudrAndCarbonDds({
      farmName: 'Test Soy Holding',
      parcels: [{
        parcelId: 'P-1',
        commodity: 'soy',
        areaHectares: 12,
        centroidLat: 48.62,
        centroidLon: 12.18,
        landUsePriorTo2020Dec31: 'cropland',
      }],
    })
    expect(soyNoPolygon.deforestationFreeVerified).toBe(false)
    expect(soyNoPolygon.nonCompliantParcelIds).toContain('P-1')

    const cattlePointOk = buildEudrAndCarbonDds({
      farmName: 'Test Cattle Holding',
      parcels: [{
        parcelId: 'P-2',
        commodity: 'cattle_beef',
        areaHectares: 12,
        centroidLat: 48.62,
        centroidLon: 12.18,
        landUsePriorTo2020Dec31: 'permanent_grassland',
      }],
    })
    expect(cattlePointOk.deforestationFreeVerified).toBe(true)
    expect(cattlePointOk.nonCompliantParcelIds).toEqual([])
  })

  it('flags oversized StVZO agricultural road transport combinations (#84)', () => {
    const res = evaluateRoadTransportStvzo({
      combinationLabel: 'Tractor with mounted implement',
      widthMeters: 3.45,
      heightMeters: 3.9,
      lengthMeters: 15.5,
      grossWeightTonnes: 42,
      heaviestSingleAxleTonnes: 10.5,
      axleIsDriven: true,
      maxDesignSpeedKmh: 40,
      hasSection70ExemptionPermit: false,
      warningBoardsAndBeaconActive: true,
    })
    expect(res.roadLegal).toBe(false)
    expect(res.violations.length).toBeGreaterThan(0)
  })

  it('flags under-ballasted front axle and recommends front ballast (#95)', () => {
    const lightFront = evaluateTractorBallast({
      enginePowerKw: 160,
      currentFrontAxleKg: 1800,
      currentRearAxleKg: 6200,
      hitchType: 'three_point_mounted',
      annualHeavyDraftHours: 450,
    })
    expect(lightFront.status).toBe('add_front_ballast')
    expect(lightFront.recommendedFrontBallastDeltaKg).toBeGreaterThan(0)
  })

  it('flags cold-chain reefer excursions accurately (#99)', () => {
    const excursion = evaluateColdChainReefer({
      product: 'raw_milk',
      tempSamplesC: [4.0, 9.5, 11.2, 11.8, 12.0, 11.5],
      sampleIntervalMinutes: 20,
    })
    expect(excursion.status).not.toBe('compliant')
    expect(excursion.quarantineRequired).toBe(true)
    expect(excursion.excursionMinutes).toBeGreaterThan(0)
  })
})

describe('Round 4 Audit Regressions: Interoperability, OpenAPI, SDK & Native Client', () => {
  it('generates OpenAPI 3.1 with accurate operation count and security schemes (#117, #132)', () => {
    const spec = buildOpenApi31Spec('https://farm.example.org') as any
    const paths = Object.keys(spec.paths)
    let ops = 0
    for (const p of paths)
      ops += Object.keys(spec.paths[p]).length
    // 312 paths since a drone sends what it recorded and flights can be replayed.
    expect(paths.length).toBe(312)
    expect(ops).toBe(329)
    expect(spec.servers[0].url).toBe('https://farm.example.org')

    // /api/agriculture/planning-fields is cookie-only (not apiKeyAuth).
    const planningSec = spec.paths['/api/agriculture/planning-fields']?.get?.security ?? []
    expect(JSON.stringify(planningSec)).not.toContain('apiKeyAuth')
    expect(JSON.stringify(planningSec)).toContain('cookieAuth')

    // /api/calendar/holding.ics allows scoped API key auth.
    const icsSec = spec.paths['/api/calendar/holding.ics']?.get?.security ?? []
    expect(JSON.stringify(icsSec)).toContain('apiKeyAuth')
  })

  it('includes DTSTAMP and skips invalid startsAt dates in RFC 5545 ICS export (#117)', () => {
    const ics = buildHoldingCalendarIcs('Gut Nord', [
      {
        uid: 'ev-valid',
        summary: 'Weed scan',
        description: 'Morning RTK scouting flight',
        startsAt: '2026-06-15T08:00:00Z',
      },
      {
        uid: 'ev-invalid',
        summary: 'Broken date',
        description: 'Should be skipped',
        startsAt: 'not-a-date',
      },
    ])
    expect(ics).toContain('DTSTAMP:')
    expect(ics).toContain('UID:ev-valid')
    expect(ics).not.toContain('UID:ev-invalid')
  })

  it('generates TypeScript SDK with custom baseUrl, OpenFarmApiError, and binary support (#117)', () => {
    const src = generateTypeScriptSdkSource('https://demo.openfarm.ing')
    expect(src).toContain('https://demo.openfarm.ing')
    expect(src).toContain('class OpenFarmApiError')
    expect(src).toContain('requestBytes')
  })

  it('requires explicit welfare telemetry when completing a herding move via native client (#120)', async () => {
    const profile = { id: 'p1', name: 'Test', url: 'https://openfarm.ing', token: 'tok', farmId: 1 }
    let caught: unknown = null
    try {
      await runHerdingAction(profile, 42, 'complete')
    }
    catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(HttpRejectionError)
    expect((caught as HttpRejectionError).status).toBe(422)
  })

  it('never falls back to demo telemetry when an authenticated native profile hits HTTP 429 (#133)', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response('rate limited', { status: 429 })) as unknown as typeof fetch
    try {
      const profile = { id: 'p1', name: 'Live Holding', url: 'https://openfarm.ing', token: 'secret-token', farmId: 1 }
      await expect(fetchFarmDashboard(profile)).rejects.toThrow(/429/)
    }
    finally {
      globalThis.fetch = origFetch
    }
  })
})

describe('Round 4 Audit Regressions: Frontend CSS, STX, WCAG & i18n', () => {
  it('restores shared .tech-diagram, .rail, reduced-motion, and 440px brand-word in site.css (#136, #142, #159)', () => {
    const siteCss = readFileSync(join(ROOT, 'public/site.css'), 'utf8')
    expect(siteCss).toContain('.tech-diagram')
    expect(siteCss).toContain('.rail')
    expect(siteCss).toContain('.herd-play-toggle')
    expect(siteCss).toContain('prefers-reduced-motion: reduce')
    expect(siteCss).toContain('@media (max-width: 439px)')
  })

  it('defines .console-banner, .console-banner-error, and .console-banner-ok in console.css (#137)', () => {
    const consoleCss = readFileSync(join(ROOT, 'public/console.css'), 'utf8')
    expect(consoleCss).toContain('.console-banner')
    expect(consoleCss).toContain('.console-banner-error')
    expect(consoleCss).toContain('.console-banner-ok')
  })

  it('does not mix server-only arrays with client signals in dashboard/security.stx (#139)', () => {
    const secView = readFileSync(join(ROOT, 'resources/views/dashboard/security.stx'), 'utf8')
    expect(secView).not.toContain('activeCanaries.length + opsCanaryDelta()')
    expect(secView).not.toContain('breakGlassGrants.length + opsBreakGlassDelta()')
  })

  it('dismisses hover-opened mega-menus on Escape in site-chrome.js (#143)', () => {
    const chromeJs = readFileSync(join(ROOT, 'public/site-chrome.js'), 'utf8')
    expect(chromeJs).toContain('.has-mega.mega-open, .has-mega:hover')
  })

  it('opens a mega-menu from the keyboard only on purpose, never on focus alone', () => {
    const chromeJs = readFileSync(join(ROOT, 'public/site-chrome.js'), 'utf8')
    const siteCss = readFileSync(join(ROOT, 'public/site.css'), 'utf8')
    expect(siteCss).toContain('.has-mega.mega-open > .mega')
    expect(siteCss).not.toMatch(/\.has-mega:focus-within\s*>\s*\.mega/)
    expect(chromeJs).toContain("trigger.setAttribute('aria-keyshortcuts', 'ArrowDown')")
    // A transitioned visibility would still be hidden when focus() runs.
    const openRule = siteCss.slice(siteCss.indexOf('.has-mega.mega-open > .mega {'))
    expect(openRule.slice(0, openRule.indexOf('}'))).toContain('visibility 0s')
  })

  it('aligns agronomy share query temperature clamp to [-30, 55] (#158)', () => {
    expect(parseAgronomyShareQuery('?temp=-28').airTemp).toBe(-28)
    expect(parseAgronomyShareQuery('?temp=-50').airTemp).toBe(-30)
    expect(parseAgronomyShareQuery('?temp=53').airTemp).toBe(53)
    expect(parseAgronomyShareQuery('?temp=70').airTemp).toBe(55)
  })

  it('defines localized apiDocs.eyebrow and twoFactorSetup keys across EN, DE, NL with zero em/en-dashes (#141, #150)', () => {
    for (const locale of ['en', 'de', 'nl']) {
      const raw = readFileSync(join(ROOT, `resources/translations/${locale}.json`), 'utf8')
      expect(raw).not.toMatch(/[—–]/)
      const parsed = JSON.parse(raw) as Record<string, any>
      expect(typeof parsed.apiDocs?.eyebrow).toBe('string')
      expect(parsed.apiDocs.eyebrow.length).toBeGreaterThan(2)
      expect(typeof parsed.twoFactorSetup?.heading).toBe('string')
      expect(typeof parsed.agronomyLab?.noscriptNotice).toBe('string')
    }
  })
})
