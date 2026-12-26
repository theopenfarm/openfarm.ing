import assert from 'node:assert/strict'
import { Auth, authCookieName, enableTwoFactor, generateTwoFactorRecoveryCodes, generateTwoFactorSecret, generateTwoFactorToken, RateLimiter, register } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'
import { grantFarmTeamAccess } from '../../app/Support/team/access'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
// As in production, the confirmations share the database file.
configureOperationalStorePath(privateDatabase)
mail.fake()
await injectGlobalAutoImports()

const origin = 'http://localhost'
const email = 'owner@farm.test'
const password = 'the-owners-own-password-1234'
await register({ email, password, name: 'Owner' })
const userId = Number((await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst())!.id)
await db.insertInto('farms').values({ id: 1, user_id: userId, name: 'Home farm', slug: 'home' }).execute()
await db.unsafe(`INSERT INTO security_incidents(id, uuid, farm_id, threat_kind, subject, severity, status, zone_label, summary, legal_hold, legal_hold_case_ref) VALUES (1, 'i1', 1, 'intruder', 'person', 'high', 'open', 'Yard', 'Someone at the gate', 1, 'POL-1')`)

async function send(path: string, body: Record<string, unknown> | null, headers: Record<string, string>) {
  const html = headers.Accept === 'text/html'
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Accept': 'application/json', 'Content-Type': html ? 'application/x-www-form-urlencoded' : 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', ...headers },
    body: body ? (html ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body)) : undefined,
  }))
  assert(response instanceof Response)
  return { status: response.status, location: response.headers.get('location'), response, body: html || !String(response.headers.get('content-type')).includes('json') ? {} : await response.json() as Record<string, unknown> }
}
const mode = async () => (await db.selectFrom('perimeter_zones').select(['security_mode']).where('farm_id', '=', 1).where('superseded_by_id', 'is', null).executeTakeFirst())?.security_mode
const held = async () => Boolean((await db.selectFrom('security_incidents').select(['legal_hold']).where('id', '=', 1).executeTakeFirst())?.legal_hold)
const refused = (answer: { status: number, body: Record<string, unknown> }, what: string) => assert.deepEqual([answer.status, answer.body.code], [403, 'step_up_required'], what)

// A session from long ago: signed in, but nobody proved anything lately.
const old = { Cookie: `${authCookieName()}=${String((await Auth.loginUsingId(userId))!.token)}` }

// 1. Arming and the halt never ask.
assert.equal((await send('/api/security/mode', { mode: 'away_holiday' }, old)).status, 200)
assert.equal(await mode(), 'away_holiday')
assert.equal((await send('/api/emergency/halt', { reason: 'test' }, old)).status, 200)

// 2. Ending holiday mode, releasing the hold and exporting evidence do, and nothing happens without it.
refused(await send('/api/security/mode', { mode: 'working_day' }, old), 'ending holiday mode')
assert.equal(await mode(), 'away_holiday')
assert.equal((await send('/api/security/mode', { mode: 'away_holiday' }, old)).status, 200, 'staying in it does not')
refused(await send('/api/security/incidents/1/legal-hold', { legal_hold: false }, old), 'releasing a hold')
assert.equal(await held(), true)
assert.equal((await send('/api/security/incidents/1/legal-hold', { legal_hold: true, case_ref: 'POL-2' }, old)).status, 200, 'locking evidence does not ask')
refused(await send('/api/security/incidents/1/evidence', null, old), 'exporting evidence')
refused(await send('/api/account/gdpr-export', null, old), 'exporting the account')
refused(await send('/api/security/predator-dossier/1', null, old), 'compiling a dossier')
assert.equal((await send('/api/account/gdpr-export', null, { ...old, Accept: 'text/html' })).location, `/account/confirm?next=${encodeURIComponent('/account#privacy')}`)

// 3. A form is sent to the page that asks, and back to the console afterwards.
const page = { ...old, Accept: 'text/html' }
const asked = await send('/api/security/mode', { mode: 'working_day', farm_id: '1' }, page)
assert.equal(asked.status, 303)
const confirmUrl = new URL(asked.location!, origin)
assert.equal(confirmUrl.pathname, '/account/confirm')
const next = confirmUrl.searchParams.get('next')!
assert.match(next, /^\/dashboard\/security\?farm(?:_id)?=1$/)
assert.match((await send('/api/auth/confirm', { password: 'not-the-password', next }, page)).location!, /^\/account\/confirm\?e=wrong&next=/)
assert.equal((await send('/api/auth/confirm', { password, next }, page)).location, next)
assert.equal((await send('/api/auth/confirm', { password, next: 'https://evil.example/' }, page)).location, '/dashboard', 'never to another site')
assert.equal((await send('/api/security/mode', { mode: 'working_day' }, old)).status, 200)
assert.equal(await mode(), 'working_day')
assert.equal((await send('/api/security/incidents/1/evidence', null, old)).status, 200)
assert.equal((await send('/api/account/gdpr-export', null, old)).status, 200)
assert.equal((await send('/api/security/incidents/1/legal-hold', { legal_hold: false }, old)).status, 200)
assert.equal(await held(), false)

// 4. It is this session's, and five minutes long.
const elsewhere = { Cookie: `${authCookieName()}=${String((await Auth.loginUsingId(userId))!.token)}` }
refused(await send('/api/security/incidents/1/evidence', null, elsewhere), 'another device of the same person')
const now = Date.now
try {
  Date.now = () => now() + 301_000
  refused(await send('/api/security/incidents/1/evidence', null, old), 'after five minutes')
}
finally {
  Date.now = now
}

// 5. Signing in counts; refreshing a token does not.
const client = await send('/api/auth/sign-in', { email, password }, { 'Origin': '', 'Sec-Fetch-Site': '' })
const native = client.body as { token: string, refresh_token?: string }
assert(native.refresh_token, 'an API client signed in')
assert.equal((await send('/api/security/incidents/1/evidence', null, { Authorization: `Bearer ${native.token}` })).status, 200)
const renewed = (await send('/api/auth/refresh', { refresh_token: native.refresh_token }, {})).body as { token: string }
const bearer = { Authorization: `Bearer ${renewed.token}` }
refused(await send('/api/security/incidents/1/evidence', null, bearer), 'a refreshed session')
assert.equal((await send('/api/auth/confirm', { password }, bearer)).status, 200, 'an API client confirms with its token')
assert.equal((await send('/api/security/incidents/1/evidence', null, bearer)).status, 200)

// 6. Releasing a hold is the owner's, unless the owner lends it to a co-manager for a few minutes.
const helperEmail = 'helper@farm.test'
await register({ email: helperEmail, password, name: 'Helper' })
const helperId = Number((await db.selectFrom('users').select(['id']).where('email', '=', helperEmail).executeTakeFirst())!.id)
await db.updateTable('users').set({ email_verified_at: '2026-01-01 00:00:00' }).where('id', '=', helperId).execute()
assert(grantFarmTeamAccess({ farmId: 1, email: helperEmail, displayName: 'Helper', role: 'co_manager', invitedByUserId: userId }).ok)
const helper = { Cookie: `${authCookieName()}=${String((await Auth.loginUsingId(helperId))!.token)}` }
assert.equal((await send('/api/auth/confirm', { password }, helper)).status, 200)
assert.equal((await send('/api/security/incidents/1/legal-hold', { legal_hold: true, case_ref: 'POL-3' }, helper)).status, 200, 'a co-manager can lock evidence')
const release = () => send('/api/security/incidents/1/legal-hold', { legal_hold: false }, helper)
const breakGlass = (body: Record<string, unknown>, who: Record<string, string>) => send('/api/security/break-glass', { farm_id: 1, ...body }, who)
const refusal = await release()
assert.deepEqual([refusal.status, refusal.body.code], [403, 'owner_approval_required'])
const ask = { operation: 'request', scope: 'legal_hold_release', reason: 'The insurer closed the case today.', ttlSeconds: 900 }
assert.equal((await breakGlass({ ...ask, scope: 'firmware_key_rotate' }, helper)).status, 422, 'nothing is offered that nothing checks')
assert.equal((await breakGlass(ask, old)).status, 422, 'the owner needs no grant')
const requested = await breakGlass(ask, helper)
assert.equal(requested.status, 201)
const grantId = (requested.body.data as { id: string }).id
assert.equal((await release()).status, 403, 'asking is not enough')
assert.equal((await breakGlass({ operation: 'approve', grantId }, helper)).status, 403, 'nor can they approve it themselves')
assert.equal(await held(), true)
assert.match((await breakGlass({ operation: 'approve', grantId, farm_id: '1' }, page)).location!, /^\/dashboard\/security\?ok=break_glass_approve&farm(?:_id)?=1$/)
assert.equal((await release()).status, 200, 'the approved grant opens it')
assert.equal(await held(), false)
assert.equal((await send('/api/security/incidents/1/legal-hold', { legal_hold: true, case_ref: 'POL-3' }, helper)).status, 200)
assert.equal((await breakGlass({ operation: 'revoke', grantId }, old)).status, 200)
assert.equal((await release()).status, 403, 'a revoked grant closes it')
assert.equal(await held(), true)

// 7. With two-factor sign-in on, the password alone is not enough; a recovery code is.
const secret = generateTwoFactorSecret()
assert.equal(await enableTwoFactor(userId, secret, await generateTwoFactorToken(secret)), true)
const [code] = await generateTwoFactorRecoveryCodes(userId)
assert.equal((await send('/api/auth/confirm', { password }, elsewhere)).status, 422)
refused(await send('/api/security/incidents/1/evidence', null, elsewhere), 'the password did not confirm it')
assert.equal((await send('/api/auth/confirm', { code: '000000' }, elsewhere)).status, 401)
assert.equal((await send('/api/auth/confirm', { code: code! }, elsewhere)).status, 200)
assert.equal((await send('/api/security/incidents/1/evidence', null, elsewhere)).status, 200)

// 8. Guessing locks, and says so.
await RateLimiter.resetAttempts(`2fa:${userId}`)
const guesses = []
for (let i = 0; i < 5; i++)
  guesses.push((await send('/api/auth/confirm', { code: '000000' }, elsewhere)).status)
assert.deepEqual(guesses, [401, 401, 401, 401, 429])
assert.equal((await send('/api/auth/confirm', { password }, {})).status, 401, 'and it needs a session')

console.log(JSON.stringify({ oracle: 'step-up' }))
