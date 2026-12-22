import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { eraseHoldingKv } from '../../app/Support/account-erasure/holding-kv'
import { calendarLinkOf } from '../../app/Support/holding-calendar'
import { grantFarmTeamAccess, revokeFarmTeamAccess } from '../../app/Support/team/access'
import { opsKvRows } from '../../app/Support/sqlite-kv'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password, email_verified_at) VALUES
    (1, 'Owner', 'owner@farm.test', 'x', '2026-01-01 00:00:00'),
    (2, 'Manager', 'manager@farm.test', 'x', '2026-01-01 00:00:00'),
    (3, 'Agronomist', 'agronomist@farm.test', 'x', '2026-01-01 00:00:00');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Meadow', 'meadow', 'grass', 8), (2, 1, 'Paddock', 'paddock', 'grass', 5);
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES (1, 1, 1, 'Ewes', 'ewes', 40), (2, 1, 1, 'Heifers', 'heifers', 20), (3, 1, 1, 'Lapsed', 'lapsed', 20);
  INSERT INTO missions(farm_id, field_id, status, purpose, planned_hectares, planned_from) VALUES (1, 1, 'scheduled', 'wildlife-rescue', 8, '${inHours(72).slice(0, 10)}');
  INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, reason, status, expires_at) VALUES
    (1, 1, 1, 1, 2, 'rotation', 'planned', '${inHours(12)}'),
    (2, 1, 2, 1, 2, 'rotation', 'authorised', '${inHours(1)}'),
    (3, 1, 3, 1, 2, 'rotation', 'planned', '${inHours(-1)}');
`)

const grant = (email: string, role: 'co_manager' | 'agronomist') => grantFarmTeamAccess({ farmId: 1, email, displayName: email, role, fieldIds: null, invitedByUserId: 1 } as Parameters<typeof grantFarmTeamAccess>[0])
const managerGrant = grant('manager@farm.test', 'co_manager')
assert(managerGrant.ok)
grant('agronomist@farm.test', 'agronomist')
const cookieFor = async (userId: number) => `${authCookieName()}=${String((await Auth.loginUsingId(userId))!.token)}`
const [owner, manager, agronomist] = [await cookieFor(1), await cookieFor(2), await cookieFor(3)]

async function call(path: string, options: { cookie?: string, method?: string, html?: boolean, referer?: string } = {}) {
  const headers: Record<string, string> = { Accept: options.html ? 'text/html' : 'application/json', Origin: 'http://localhost' }
  if (options.cookie)
    headers.Cookie = options.cookie
  if (options.referer)
    headers.Referer = options.referer
  const post = options.method === 'POST'
  if (post)
    headers['Content-Type'] = options.html ? 'application/x-www-form-urlencoded' : 'application/json'
  const response = await serverResponse(new Request(`http://localhost${path}`, { method: options.method ?? 'GET', headers, body: post ? (options.html ? 'farm_id=1' : '{"farm_id":1}') : undefined }))
  assert(response instanceof Response)
  return { status: response.status, headers: response.headers, text: (await response.text()).replace(/\r\n /g, '') }
}
const makeLink = async (cookie: string) => {
  const made = await call('/api/calendar/links', { cookie, method: 'POST' })
  assert.equal(made.status, 201, made.text)
  return new URL(JSON.parse(made.text).data.url).pathname
}

// 1. The download lists what is ahead; a lapsed proposal is not.
const english = await call('/api/calendar/holding.ics?farm=1', { cookie: owner })
assert.equal(english.status, 200)
assert.match(english.text, /SUMMARY:Approve herd move: Ewes\\, Meadow to Paddock/)
assert.match(english.text, /SUMMARY:Start herd move: Heifers\\, Meadow to Paddock/)
assert.match(english.text, /SUMMARY:Flight: Meadow \(Wildlife detection before mowing\)/)
assert(!english.text.includes('Lapsed'))
const german = await call('/api/calendar/holding.ics?farm=1', { cookie: owner, referer: 'http://localhost/de/dashboard/flights?farm=1' })
assert.match(german.text, /SUMMARY:Herdentrieb freigeben: Ewes\\, Meadow nach Paddock/)

// 2. Only who may read the calendar gets a link, and it needs no sign-in.
assert.equal((await call('/api/calendar/links', { method: 'POST' })).status, 401)
assert.equal((await call('/api/calendar/links', { cookie: agronomist, method: 'POST' })).status, 403)
const first = await makeLink(owner)
const read = await call(first)
assert.equal(read.status, 200)
assert.match(read.headers.get('content-type') ?? '', /text\/calendar/)
assert.match(read.headers.get('x-robots-tag') ?? '', /noindex/)
assert.match(read.text, /Approve herd move/)
assert.match(read.text, /renew this calendar link/)
assert.equal((await call(`${first.slice(0, -1)}${first.endsWith('A') ? 'B' : 'A'}`)).status, 403, 'a forged link reads nothing')

// 3. A new link ends the old one, and leaves other people's alone.
const managers = await makeLink(manager)
const second = await makeLink(owner)
assert.deepEqual([(await call(first)).status, (await call(second)).status, (await call(managers)).status], [403, 200, 200])

// 4. From the page: the language of the page, shown once, then ended.
const posted = await call('/api/calendar/links', { cookie: owner, method: 'POST', html: true, referer: 'http://localhost/de/dashboard/flights?farm=1' })
assert.equal(posted.status, 303)
assert.match(posted.headers.get('location') ?? '', /^\/de\/dashboard\/flights\?reveal=[a-f0-9]{48}&farm=1#calendar$/)
assert.equal(calendarLinkOf(1, 1)?.payload.locale, 'de')
assert.equal((await call('/api/calendar/links/revoke', { cookie: owner, method: 'POST' })).status, 200)
assert.equal((await call(second)).status, 403)
assert.equal(calendarLinkOf(1, 1), null)

// 5. A link has its maker's access of today, and goes with their account.
revokeFarmTeamAccess(1, managerGrant.grant.id)
assert.equal((await call(managers)).status, 403, 'access ended, so the link reads nothing')
assert.equal(opsKvRows('holding_calendar_links').length, 1)
eraseHoldingKv([], 2, 'manager@farm.test', true)
assert.equal(opsKvRows('holding_calendar_links').length, 0, 'the link on someone else\'s holding is erased with the account')

seed.close()
console.log(JSON.stringify({ oracle: 'holding-calendar', moves: true, language: true, link: true, access: true }))
