import type { AuthenticatedUser } from '@stacksjs/types'
import { describe, expect, it } from 'bun:test'
import { gates } from '../../app/Gates'
import { visitsFor } from '../../app/Support/account'
import { parsePlanningDeclaration, parsePlanningPreview } from '../../app/Support/drone/planning-wire'
import { isSameOriginRequest } from '../../app/Support/sameOrigin'
import { clearLocaleCookie, clearPkceCookie, clearStateCookie, localeCookie, localeFromRequest, pkceCookie, pkceFromRequest, stateCookie, stateFromRequest } from '../../app/Support/social'
import { withLocalePrefix } from '../../app/Support/formResponse'

// A signed-in user with every column the User model requires; the gates may
// read only the id, but they receive the whole row in production.
function signedInUser(id: number, email: string): AuthenticatedUser {
  return {
    id,
    email,
    name: 'Gate Test User',
    salutationName: 'Gate',
    password: '',
    avatar: '',
    uuid: `gate-test-${id}`,
    public_key: null,
    two_factor_secret: '',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  }
}

describe('authorization gates', () => {
  it('require explicit RBAC roles and never grant access by email domain', async () => {
    const spoofedEmail = signedInUser(999_999_001, 'attacker@stacksjs.org')
    const invalidId = signedInUser(0, 'admin@stacksjs.org')

    expect(await gates['access-admin'](null)).toBe(false)
    expect(await gates['edit-settings'](null)).toBe(false)
    expect(gates['view-dashboard'](null)).toBe(false)

    expect(await gates['access-admin'](invalidId)).toBe(false)
    expect(await gates['edit-settings'](invalidId)).toBe(false)

    expect(await gates['access-admin'](spoofedEmail)).toBe(false)
    expect(await gates['edit-settings'](spoofedEmail)).toBe(false)
    expect(gates['view-dashboard'](spoofedEmail)).toBe(true)
  })
})

describe('same-origin CSRF guard', () => {
  it('accepts same-origin browser posts and non-browser API calls', () => {
    const sameOrigin = new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: {
        'host': 'openfarm.ing',
        'origin': 'https://openfarm.ing',
        'sec-fetch-site': 'same-origin',
      },
    })
    const nonBrowser = new Request('https://openfarm.ing/api/dashboard/flight', { method: 'POST' })

    expect(isSameOriginRequest(sameOrigin)).toBe(true)
    expect(isSameOriginRequest(nonBrowser)).toBe(true)
  })

  it('rejects cross-site fetch metadata, foreign origins, null origin, and foreign referers', () => {
    expect(isSameOriginRequest(new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: { 'host': 'openfarm.ing', 'sec-fetch-site': 'cross-site', 'origin': 'https://evil.example' },
    }))).toBe(false)

    expect(isSameOriginRequest(new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: { host: 'openfarm.ing', origin: 'https://evil.example' },
    }))).toBe(false)

    expect(isSameOriginRequest(new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: { host: 'openfarm.ing', origin: 'null' },
    }))).toBe(false)

    expect(isSameOriginRequest(new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: { host: 'openfarm.ing', referer: 'https://evil.example/form' },
    }))).toBe(false)
  })
})

describe('OAuth state and PKCE cookies', () => {
  it('uses SameSite=None; Secure for Apple form_post and SameSite=Lax for Google', () => {
    expect(stateCookie('apple', 'state-1')).toContain('SameSite=None; Secure')
    expect(clearStateCookie('apple')).toContain('SameSite=None; Secure')
    expect(stateCookie('google', 'state-2')).toContain('SameSite=Lax')
    expect(pkceCookie('google', 'verifier-abc')).toContain('HttpOnly')
    expect(clearPkceCookie('google')).toContain('Max-Age=0')
  })

  it('reads the last matching cookie and fails closed on malformed percent-encoding', () => {
    const valid = new Request('https://openfarm.ing/api/auth/google/callback', {
      headers: { cookie: 'of_oauth_google=old; of_oauth_google=fresh; of_oauth_pkce_google=v1; of_oauth_pkce_google=v2' },
    })
    expect(stateFromRequest(valid, 'google')).toBe('fresh')
    expect(pkceFromRequest(valid, 'google')).toBe('v2')

    const malformed = new Request('https://openfarm.ing/api/auth/google/callback', {
      headers: { cookie: 'of_oauth_google=%E0%A4%A' },
    })
    expect(stateFromRequest(malformed, 'google')).toBeNull()
  })
})

describe('OAuth sign-in language', () => {
  it('carries the starting page\'s language to the callback in its own cookie', () => {
    expect(localeCookie('google', 'de')).toBe(`of_oauth_locale_google=de; Path=/; Max-Age=600; HttpOnly; SameSite=Lax${localeCookie('google', 'de').endsWith('; Secure') ? '; Secure' : ''}`)
    expect(localeCookie('apple', 'nl')).toContain('SameSite=None; Secure')
    expect(clearLocaleCookie('google')).toContain('Max-Age=0')
    const callback = (cookie: string) => new Request('https://openfarm.ing/api/auth/google/callback', { headers: { cookie } })
    expect(localeFromRequest(callback('of_oauth_google=state; of_oauth_locale_google=de'), 'google')).toBe('de')
    expect(localeFromRequest(callback('of_oauth_locale_google=fr'), 'google')).toBe('en')
    expect(localeFromRequest(callback('of_oauth_google=de'), 'google')).toBe('en')
    expect(localeFromRequest(callback('of_oauth_locale_apple=nl'), 'google')).toBe('en')
  })

  it('lands the callback\'s redirects in that language', () => {
    expect(withLocalePrefix('/dashboard', '/de')).toBe('/de/dashboard')
    expect(withLocalePrefix('/login?e=2fa', '/nl')).toBe('/nl/login?e=2fa')
    expect(withLocalePrefix('/de/dashboard', '/de')).toBe('/de/dashboard')
    expect(withLocalePrefix('/dashboard', '')).toBe('/dashboard')
    expect(withLocalePrefix('//evil.example', '/de')).toBe('/')
  })
})

describe('verified email gating for visitsFor', () => {
  it('returns no visits when email is empty or unverified', async () => {
    expect(await visitsFor('')).toEqual([])
    expect(await visitsFor('farmer@example.com', { verified: false })).toEqual([])
  })
})

describe('drone planning wire validation', () => {
  const validDeclarationObj = {
    version: 1,
    operation: 'agriculture-observation-plan',
    requestId: 'req-1',
    context: { farmId: 1, fieldId: 2, declarationId: 'decl-1' },
    geometry: {
      frame: 'LOCAL_NED',
      horizontalUnit: 'm',
      heightDatum: 'WGS84_ELLIPSOID',
      evidence: 'operator-declared-metric',
      sourceReference: 'ref-1',
    },
    config: {
      version: 1,
      id: 'cfg-1',
      survey: { altitudeM: 30 },
      parcels: [{ id: 'p1' }],
      radiometry: { bands: ['rgb'] },
      gridResolutionM: 1,
    },
  }

  it('accepts a valid v1 declaration and rejects duplicate keys or huge node counts', () => {
    const parsed = parsePlanningDeclaration(JSON.stringify(validDeclarationObj))
    expect(parsed.requestId).toBe('req-1')
    expect(parsed.context).toEqual({ farmId: 1, fieldId: 2, declarationId: 'decl-1' })

    const duplicateKey = `{"version":1,${JSON.stringify(validDeclarationObj).slice(1)}`
    expect(() => parsePlanningDeclaration(duplicateKey)).toThrow()

    const huge = { ...validDeclarationObj, config: { ...validDeclarationObj.config, parcels: Array.from({ length: 26_000 }, () => 1) } }
    expect(() => parsePlanningDeclaration(JSON.stringify(huge))).toThrow()
  })

  it('validates lanes objects and assumptions strings in preview output', () => {
    const declaration = parsePlanningDeclaration(JSON.stringify(validDeclarationObj))
    const source = { sha256: 'a'.repeat(64), byteLength: 42 }
    const basePreview = {
      version: 1,
      kind: 'farming-observation-planning-preview',
      operation: 'agriculture-observation-plan',
      status: 'planned',
      requestId: 'req-1',
      context: { farmId: 1, fieldId: 2, declarationId: 'decl-1' },
      geometry: validDeclarationObj.geometry,
      source: { ...source, encoding: 'utf-8' },
      plan: {
        version: 1,
        config: validDeclarationObj.config,
        survey: {
          version: 1,
          config: validDeclarationObj.config,
          areaM2: 2.56,
          lanes: [{ id: 'l1', headingDeg: 0, lengthM: 10 }],
          footprintM: 4,
          gsdM: 0.01,
          captureSpacingM: 1,
          triggerIntervalMs: 500,
          estimatedPhotos: 10,
          distanceM: 50,
          estimatedSeconds: 20,
          requiredWh: 5,
          assumptions: ['flat ground'],
        },
        assumptions: ['flat ground'],
      },
      ownershipVerified: false,
      geometryVerified: false,
      physicalFlightEnabled: false,
      observationPerformed: false,
      dispatchPerformed: false,
    }

    expect(parsePlanningPreview(`${JSON.stringify(basePreview)}\n`, declaration, source).status).toBe('planned')

    const badLanes = structuredClone(basePreview)
    badLanes.plan.survey.lanes = [123 as any]
    expect(() => parsePlanningPreview(`${JSON.stringify(badLanes)}\n`, declaration, source)).toThrow()

    const badAssumptions = structuredClone(basePreview)
    badAssumptions.plan.survey.assumptions = [42 as any]
    expect(() => parsePlanningPreview(`${JSON.stringify(badAssumptions)}\n`, declaration, source)).toThrow()
  })
})
