import { describe, expect, it } from 'bun:test'
import FeatureIndexAction from '../../app/Actions/Catalog/FeatureIndexAction'
import FeatureShowAction from '../../app/Actions/Catalog/FeatureShowAction'
import UseCaseIndexAction from '../../app/Actions/Catalog/UseCaseIndexAction'
import UseCaseShowAction from '../../app/Actions/Catalog/UseCaseShowAction'
import CsrfPrimeAction from '../../app/Actions/Security/CsrfPrimeAction'
import { localizedLocation, seeOther } from '../../app/Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../app/Support/sameOrigin'
import { authCookieName } from '@stacksjs/auth'
import { allSessionTokensFromRequest } from '../../app/Support/session'
import { clearNonceCookie, nonceCookie, nonceFromRequest } from '../../app/Support/social'

describe('formResponse locale preservation and cache headers', () => {
  it('preserves /de and /nl locale prefixes on HTML form redirects and adds private no-store', () => {
    const deReq = new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: { Referer: 'https://openfarm.ing/de/dashboard/flights' },
    })
    const nlReq = new Request('https://openfarm.ing/api/demo-requests', {
      method: 'POST',
      headers: { Cookie: 'locale=nl' },
    })
    const enReq = new Request('https://openfarm.ing/api/demo-requests', {
      method: 'POST',
      headers: { Referer: 'https://openfarm.ing/contact' },
    })

    const deRes = seeOther('/dashboard/flights?ok=scheduled', deReq)
    expect(deRes.status).toBe(303)
    expect(deRes.headers.get('location')).toBe('/de/dashboard/flights?ok=scheduled')
    expect(deRes.headers.get('cache-control')).toBe('private, no-store')

    expect(localizedLocation('/booked', nlReq)).toBe('/nl/booked')
    expect(localizedLocation('/', nlReq)).toBe('/nl/')
    expect(localizedLocation('/booked', enReq)).toBe('/booked')
    expect(localizedLocation('/api/features', deReq)).toBe('/api/features')
  })
})

describe('sameOrigin CSRF guard hardening', () => {
  it('fails closed on missing/unreadable headers and cookie-bearing POSTs lacking origin signals', () => {
    expect(isSameOriginRequest(null)).toBe(false)
    expect(isSameOriginRequest({} as any)).toBe(false)

    const bareCookiePost = new Request('https://openfarm.ing/api/dashboard/flight', {
      method: 'POST',
      headers: { Cookie: 'stacks_auth_token=abc' },
    })
    expect(isSameOriginRequest(bareCookiePost)).toBe(false)

    const bearerPost = new Request('https://openfarm.ing/api/herding/plan', {
      method: 'POST',
      headers: { Authorization: 'Bearer token-123' },
    })
    expect(isSameOriginRequest(bearerPost)).toBe(true)

    const rejection = sameOriginRejection()
    expect(rejection.status).toBe(403)
    expect(rejection.headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('session and OAuth nonce helpers', () => {
  it('extracts all duplicate auth cookies plus Bearer tokens for full revocation on sign-out', () => {
    const cookieName = authCookieName()
    const req = new Request('https://openfarm.ing/api/auth/sign-out', {
      method: 'POST',
      headers: {
        Cookie: `${cookieName}=stale-1; other=x; ${cookieName}=fresh-2`,
        Authorization: 'Bearer bearer-3',
      },
    })
    const tokens = allSessionTokensFromRequest(req)
    expect(tokens).toContain('stale-1')
    expect(tokens).toContain('fresh-2')
    expect(tokens).toContain('bearer-3')
    expect(tokens.length).toBe(3)
  })

  it('sets and reads Apple OIDC nonce cookie with SameSite=None; Secure', () => {
    const cookie = nonceCookie('apple', 'nonce-xyz')
    expect(cookie).toContain('of_oauth_nonce_apple=nonce-xyz')
    expect(cookie).toContain('SameSite=None')
    expect(cookie).toContain('Secure')
    expect(clearNonceCookie('apple')).toContain('Max-Age=0')

    const req = new Request('https://openfarm.ing/api/auth/apple/callback', {
      headers: { Cookie: 'of_oauth_nonce_apple=nonce-xyz' },
    })
    expect(nonceFromRequest(req, 'apple')).toBe('nonce-xyz')
  })
})

describe('Catalog show endpoints strict slug validation and caching', () => {
  it('rejects malformed slugs with 404 instead of mutating them to 200 OK', async () => {
    const badFeature = await FeatureShowAction.handle({
      getParam: () => 'targeted-weed-control!!!',
    } as any) as Response
    expect(badFeature.status).toBe(404)

    const badUseCase = await UseCaseShowAction.handle({
      getParam: () => 'VINEYARDS',
    } as any) as Response
    expect(badUseCase.status).toBe(404)

    const goodFeature = await FeatureShowAction.handle({
      getParam: () => 'intruder-detection',
    } as any) as Response
    expect(goodFeature.status).toBe(200)
    expect(goodFeature.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=3600, stale-while-revalidate=86400')
  })

  it('lets the edge keep the catalog and leaves the CSRF cookie to its own endpoint', async () => {
    // The router seeds the CSRF cookie only on a response that is not shared,
    // so a public catalog never carries one visitor's token to the next.
    const request = { get: () => '', headers: new Headers() } as any
    for (const response of [await FeatureIndexAction.handle(request), await UseCaseIndexAction.handle(request)] as Response[]) {
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('s-maxage=3600')
      expect(response.headers.get('cache-control')).toStartWith('public')
    }

    const prime = await CsrfPrimeAction.handle(request) as Response
    expect(prime.status).toBe(204)
    expect(prime.headers.get('cache-control')).toBe('private, no-store')
    expect(await prime.text()).toBe('')
  })
})
