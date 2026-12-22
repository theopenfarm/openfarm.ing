import assert from 'node:assert/strict'
import { authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(process.env.GOOGLE_CLIENT_ID, 'open-farming-test-client', 'the test client is configured')
mail.fake()
await injectGlobalAutoImports()

// Google, answered here: each authorization code names the profile Google
// would return for it, and `foreign` stands for a token issued to another
// client. No request leaves the process.
interface Profile { email: string, verified_email: boolean, name: string, aud?: string }
const profiles = new Map<string, Profile>([
  ['new-farmer', { email: 'New.Farmer@Example.test', verified_email: true, name: 'New Farmer' }],
  ['unverified-at-google', { email: 'unverified@example.test', verified_email: false, name: 'Unverified' }],
  ['pre-registered', { email: 'victim@example.test', verified_email: true, name: 'Victim' }],
  ['returning', { email: 'returning@example.test', verified_email: true, name: 'Returning' }],
  ['foreign', { email: 'foreign@example.test', verified_email: true, name: 'Foreign', aud: 'someone-elses-client' }],
])
const calls: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = input instanceof Request ? input : new Request(String(input), init)
  const url = new URL(request.url)
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  if (url.href === 'https://oauth2.googleapis.com/token') {
    const body = await request.text()
    const params = body.startsWith('{') ? new URLSearchParams(JSON.parse(body) as Record<string, string>) : new URLSearchParams(body)
    calls.push(`token:${params.get('code')}:${params.get('code_verifier') ? 'pkce' : 'no-pkce'}`)
    return json({ access_token: `token-for-${params.get('code')}` })
  }
  const bearer = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '')
  const profile = profiles.get(bearer.replace(/^token-for-/, ''))
  if (url.href === 'https://oauth2.googleapis.com/tokeninfo')
    return json({ aud: profile?.aud ?? 'open-farming-test-client' })
  if (url.href === 'https://www.googleapis.com/oauth2/v2/userinfo' && profile)
    return json({ id: profile.email, email: profile.email, verified_email: profile.verified_email, name: profile.name })
  if (url.hostname.endsWith('googleapis.com') || url.hostname.endsWith('google.com'))
    throw new Error(`unexpected Google request ${url.href}`)
  return realFetch(input, init)
}) as typeof fetch

async function callback(code: string, options: { state?: string, cookieState?: string, pkce?: boolean, locale?: string, next?: string } = {}) {
  const state = options.state ?? 'state-1234567890'
  const cookies = [`of_oauth_google=${options.cookieState ?? 'state-1234567890'}`]
  if (options.pkce !== false)
    cookies.push('of_oauth_pkce_google=verifier-abcdefghijklmnopqrstuvwxyz0123456789-ABCDEFG')
  if (options.locale)
    cookies.push(`of_oauth_locale_google=${options.locale}`)
  if (options.next)
    cookies.push(`of_oauth_next_google=${encodeURIComponent(options.next)}`)
  const response = await serverResponse(new Request(`http://localhost/api/auth/google/callback?state=${state}&code=${code}`, { headers: { Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', Cookie: cookies.join('; ') } }))
  assert(response instanceof Response)
  const setCookies = response.headers.getSetCookie()
  return {
    status: response.status,
    location: response.headers.get('location'),
    signedIn: setCookies.some(c => c.startsWith(`${authCookieName()}=`) && !c.startsWith(`${authCookieName()}=;`)),
    clearsState: setCookies.some(c => c.startsWith('of_oauth_google=;')),
  }
}

const users = async () => (await db.selectFrom('users').select(['email']).execute()).map(u => String(u.email)).sort()
const passwordUser = (email: string, verified: boolean) => db.insertInto('users').values({ name: email, email, password: 'not-a-production-password-1234', ...(verified ? { email_verified_at: new Date().toISOString() } : {}) }).execute()

// 1. A state that does not match the cookie, or a missing PKCE verifier, ends
// the sign-in before Google is asked anything.
assert.deepEqual(await callback('new-farmer', { state: 'state-0000000000' }), { status: 303, location: '/login?e=failed', signedIn: false, clearsState: true })
assert.deepEqual(await callback('new-farmer', { pkce: false }), { status: 303, location: '/login?e=failed', signedIn: false, clearsState: true })
assert.equal(calls.length, 0, 'Google was not called')

// 2. A token Google issued to another client is refused.
assert.equal((await callback('foreign')).location, '/login?e=failed')

// 3. An address Google has not verified is refused.
assert.equal((await callback('unverified-at-google')).location, '/login?e=unverified')

// 4. A password account nobody has verified is never taken over: someone may
// have registered the victim's address first, with a password they know.
await passwordUser('victim@example.test', false)
assert.deepEqual(await callback('pre-registered'), { status: 303, location: '/login?e=unverified_local', signedIn: false, clearsState: true })
assert.equal((await db.selectFrom('users').select(['email_verified_at']).where('email', '=', 'victim@example.test').executeTakeFirst())?.email_verified_at ?? null, null, 'and it is not marked verified')

// 5. A new farmer gets a verified account, under the address in lower case,
// is signed in and lands on the dashboard in the language they started in.
assert.deepEqual(await callback('new-farmer', { locale: 'de' }), { status: 303, location: '/de/dashboard', signedIn: true, clearsState: true })
const created = await db.selectFrom('users').select(['email', 'name', 'email_verified_at']).where('email', '=', 'new.farmer@example.test').executeTakeFirst()
assert.equal(created?.name, 'New Farmer')
assert(created?.email_verified_at, 'the new account is verified')

// 6. A farmer who already has a verified account signs in to it; no second one.
await passwordUser('returning@example.test', true)
assert.deepEqual(await callback('returning'), { status: 303, location: '/dashboard', signedIn: true, clearsState: true })
// The page they were headed for before signing in, unless it is another site's.
assert.equal((await callback('returning', { next: '/dashboard/flights?farm=3', locale: 'nl' })).location, '/nl/dashboard/flights?farm=3')
assert.equal((await callback('returning', { next: '//evil.example' })).location, '/dashboard')
assert.equal((await callback('foreign', { next: '/account' })).location, '/login?e=failed&next=%2Faccount')
assert.deepEqual(await users(), ['new.farmer@example.test', 'returning@example.test', 'victim@example.test'])
assert(calls.every(c => c.endsWith(':pkce')), 'every token exchange sent the PKCE verifier')

console.log(JSON.stringify({ oracle: 'social-callback', state: true, audience: true, unverified: true, takeover: true, created: true, returning: true }))
