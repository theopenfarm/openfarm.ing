import assert from 'node:assert/strict'
import { Auth } from '@stacksjs/auth'
import { requirePasswordChange } from '@stacksjs/auth/password-change'
import { assignRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { read, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()
mail.fake()

const origin = 'http://localhost'
const given = 'given-by-a-colleague-41'
const own = 'only-i-know-this-one-73'

async function post(path: string, body: Record<string, string>, options: { token?: string, json?: boolean } = {}): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: {
      'Accept': options.json ? 'application/json' : 'text/html',
      'Content-Type': options.json ? 'application/json' : 'application/x-www-form-urlencoded',
      'Origin': origin,
      'Sec-Fetch-Site': 'same-origin',
      ...(options.token ? { Cookie: `auth-token=${options.token}` } : {}),
    },
    body: options.json ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  }))
  assert(response instanceof Response)
  return response
}
const goesTo = (response: Response) => [response.status, response.headers.get('location')]
const cookieOf = (response: Response) => decodeURIComponent(response.headers.getSetCookie().map(line => /^auth-token=([^;]+)/.exec(line)?.[1]).find(Boolean) ?? '')

// A colleague's account: an administrator, with a password somebody else typed in.
const colleague = await visitor('colleague@example.test')
await db.updateTable('users').set({ password: await (await import('@stacksjs/security')).makeHash(given) } as never).where('id', '=', colleague.id).execute()
await db.unsafe('INSERT OR IGNORE INTO roles(name, guard_name) VALUES (\'admin\', \'web\')')
await assignRole({ id: colleague.id }, 'admin')
const farmer = await visitor('farmer@example.test')
await db.insertInto('farms').values({ user_id: farmer.id, name: 'Hof Eins', slug: 'hof-eins', hectares: 12 } as never).execute()
assert.equal((await read('/api/fleet/summary', colleague.token)).status, 200, 'staff before the mark')

// 1. Marked: an open session is held from its next request, and signing in leads to the one page that is left.
assert.equal(await requirePasswordChange(colleague.id), true)
assert.equal((await read('/api/fleet/summary', colleague.token)).status, 401)
const signedIn = await post('/api/auth/sign-in', { email: colleague.email, password: given, next: '/dashboard/herding' })
assert.deepEqual(goesTo(signedIn), [303, '/password/change?next=%2Fdashboard%2Fherding'])
const token = cookieOf(signedIn)
assert(token)
assert.equal((await (await post('/api/auth/sign-in', { email: colleague.email, password: given }, { json: true })).json() as { password_change_required?: boolean }).password_change_required, true)
for (const path of ['/api/fleet/summary', '/api/herding/moves/1/replay', '/api/account/export'])
  assert.notEqual((await read(path, token)).status, 200, `${path} is closed`)
assert.notEqual((await post('/api/account/name', { name: 'Somebody Else' }, { token, json: true })).status, 200)

// 2. The page: complete, and only for who needs it.
const page = await renderPage('password/change', { token, query: 'next=/dashboard/herding' })
assert.deepEqual(unbalancedTags(page), [])
assert(page.includes('action="/api/account/password"') && page.includes('value="/dashboard/herding"') && page.includes(colleague.email))
assert((await renderPage('password/change', { token, query: 'e=password_reused' })).includes('{t:account.errPasswordReused}'))
assert(!(await renderPage('password/change', { token, query: 'e=constructor' })).includes('data-form-notice'))

async function sentTo(view: string, options: { token: string | null, locale?: 'de' | 'nl', query?: string }): Promise<string | undefined> {
  let location: string | undefined
  await renderPage(view, { ...options, onHeader: (name, value) => {
    if (name.toLowerCase() === 'location')
      location = value
  } })
  return location
}
assert.equal(await sentTo('dashboard', { token }), '/password/change')
assert.equal(await sentTo('dashboard/flights', { token, locale: 'de', query: 'farm=2' }), '/de/password/change?next=%2Fdashboard%2Fflights%3Ffarm%3D2')
assert.equal(await sentTo('account', { token, locale: 'nl' }), '/nl/password/change?next=%2Faccount')
assert.equal(await sentTo('login', { token, locale: 'de', query: 'next=/dashboard/herding' }), '/de/password/change?next=%2Fdashboard%2Fherding')
assert.equal(await sentTo('dashboard', { token: null }), undefined)
assert.equal(await sentTo('dashboard', { token: farmer.token }), undefined)
assert.equal(await sentTo('password/change', { token: farmer.token }), '/account')
assert.equal(await sentTo('password/change', { token: null, query: 'next=/dashboard/herding' }), '/login?next=%2Fdashboard%2Fherding')

// 3. What is refused leads back here, and leaves the mark.
const change = (fields: Record<string, string>) => post('/api/account/password', { current_password: given, password: own, password_confirmation: own, next: '/dashboard/herding', ...fields }, { token })
assert.deepEqual(goesTo(await change({ password_confirmation: 'something-else-1' })), [303, '/password/change?e=password_mismatch&next=%2Fdashboard%2Fherding'])
assert.deepEqual(goesTo(await change({ current_password: 'wrong-password-1' })), [303, '/password/change?e=password_current&next=%2Fdashboard%2Fherding'])
assert.deepEqual(goesTo(await change({ password: given, password_confirmation: given })), [303, '/password/change?e=password_reused&next=%2Fdashboard%2Fherding'])
assert.deepEqual(goesTo(await change({ password: 'short', password_confirmation: 'short', next: 'https://elsewhere.example' })), [303, '/password/change?e=password_length'])
assert.equal((await read('/api/fleet/summary', token)).status, 401)

// 4. Their own password: on to where they were headed, every other session ended, the given one useless.
assert.deepEqual(goesTo(await change({})), [303, '/dashboard/herding'])
assert.equal((await read('/api/fleet/summary', token)).status, 200)
assert.equal((await read('/api/fleet/summary', colleague.token)).status, 401)
assert.equal(await Auth.withVerifiedCredentials({ email: colleague.email, password: given }, async () => true), null)
assert.deepEqual(goesTo(await post('/api/auth/sign-in', { email: colleague.email, password: own })), [303, '/dashboard'])

// A password changed from the account page still answers there.
assert.deepEqual(goesTo(await post('/api/account/password', { current_password: own, password: 'yet-another-one-88', password_confirmation: 'yet-another-one-88', next: '/dashboard' }, { token })), [303, '/account?ok=password_changed#your-details'])

console.log(JSON.stringify({ oracle: 'first-password' }))
