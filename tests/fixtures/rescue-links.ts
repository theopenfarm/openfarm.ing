import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { grantFarmTeamAccess } from '../../app/Support/team/access'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password, email_verified_at) VALUES
    (1, 'Owner', 'owner@farm.test', 'x', '2026-01-01 00:00:00'),
    (2, 'Neighbour', 'neighbour@farm.test', 'x', '2026-01-01 00:00:00');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, 2, 'Next door', 'next-door');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Meadow', 'meadow', 'grass', 8), (2, 2, 'Theirs', 'theirs', 'grass', 8);
`)

const cookieFor = async (userId: number) => `${authCookieName()}=${String((await Auth.loginUsingId(userId))!.token)}`
const owner = await cookieFor(1)
const neighbour = await cookieFor(2)

async function call(path: string, options: { cookie?: string, body?: Record<string, unknown>, origin?: string } = {}) {
  const headers: Record<string, string> = { Accept: 'application/json', Origin: options.origin ?? 'http://localhost' }
  if (options.cookie)
    headers.Cookie = options.cookie
  if (options.body)
    headers['Content-Type'] = 'application/json'
  const response = await serverResponse(new Request(`http://localhost${path}`, { method: options.body ? 'POST' : 'GET', headers, body: options.body ? JSON.stringify(options.body) : undefined }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json().catch(() => null) as any, headers: response.headers }
}

const pins = [{ id: 'fawn-1', label: 'Fawn 1', lat: 52.61, lon: 10.07, confidence: 0.9 }, { id: 'fawn-2', label: 'Fawn 2', lat: 52.62, lon: 10.08, confidence: 0.8 }]

// 1. Only someone who may write a holding's fields can share its finds.
assert.equal((await call('/api/wildlife/rescue-links', { body: { field_id: 1, pins } })).status, 401, 'signed out')
assert.equal((await call('/api/wildlife/rescue-links', { cookie: neighbour, body: { field_id: 1, pins } })).status, 404, 'another holding\'s field')
assert.equal((await call('/api/wildlife/rescue-links', { cookie: owner, body: { field_id: 1 } })).status, 422, 'no recent finds to share')
const created = await call('/api/wildlife/rescue-links', { cookie: owner, body: { field_id: 1, pins } })
assert.equal(created.status, 201)
const { token, id } = created.body.data as { token: string, id: string }

// 2. A volunteer with the link, and no account, reads the finds; nothing is
// cached or indexed, and a token one character off reads nothing.
const shown = await call(`/api/wildlife/rescue/${token}`)
assert.equal(shown.status, 200)
assert.deepEqual(shown.body.data.pins.map((p: { id: string }) => p.id), ['fawn-1', 'fawn-2'])
assert.equal(shown.headers.get('cache-control'), 'private, no-store')
assert.match(shown.headers.get('x-robots-tag') ?? '', /noindex/)
const forged = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`
assert.equal((await call(`/api/wildlife/rescue/${forged}`)).status, 403, 'a forged token is refused')

// 3. The volunteer marks a fawn safe once; a second confirmation, an unknown
// fawn and a cross-site post are refused.
const confirmed = await call(`/api/wildlife/rescue/${token}/confirm`, { body: { pin_id: 'fawn-1', volunteer: 'Max' } })
assert.equal(confirmed.status, 200)
assert.deepEqual(confirmed.body.data.pins.map((p: { rescued: boolean }) => p.rescued), [true, false])
assert.equal((await call(`/api/wildlife/rescue/${token}/confirm`, { body: { pin_id: 'fawn-1', volunteer: 'Max' } })).status, 409, 'already marked safe')
assert.equal((await call(`/api/wildlife/rescue/${token}/confirm`, { body: { pin_id: 'fawn-9', volunteer: 'Max' } })).status, 400, 'no such fawn')
assert.equal((await call(`/api/wildlife/rescue/${token}/confirm`, { body: { pin_id: 'fawn-2', volunteer: 'Max' }, origin: 'https://evil.example' })).status, 403, 'a cross-site confirmation is refused')

// The field's own recent finds go on the link: unsure, open and confirmed ones,
// never one already dealt with.
seed.exec(`
  INSERT INTO missions(id, farm_id, field_id, purpose, status) VALUES (1, 1, 1, 'wildlife', 'complete');
  INSERT INTO detections(id, farm_id, mission_id, field_id, kind, label, confidence, severity, status, latitude, longitude, created_at) VALUES
    (1, 1, 1, 1, 'wildlife', 'Unsure', 0.5, 'high', 'review', 52.61, 10.07, datetime('now')),
    (2, 1, 1, 1, 'wildlife', 'Open', 0.9, 'high', 'open', 52.62, 10.08, datetime('now')),
    (3, 1, 1, 1, 'wildlife', 'Confirmed', 0.5, 'high', 'confirmed', 52.63, 10.09, datetime('now')),
    (4, 1, 1, 1, 'wildlife', 'Dismissed', 0.9, 'high', 'dismissed', 52.64, 10.10, datetime('now'));
`)
const own = await call('/api/wildlife/rescue-links', { cookie: owner, body: { field_id: 1 } })
assert.equal(own.status, 201, JSON.stringify(own.body))
const ownPins = await call(`/api/wildlife/rescue/${own.body.data.token}`)
assert.deepEqual(ownPins.body.data.pins.map((p: { label: string }) => p.label).sort(), ['Confirmed', 'Open', 'Unsure'])

// 4. Only the holding that shared the link can end it; then it reads nothing.
assert.equal((await call(`/api/wildlife/rescue-links/${id}/revoke`, { cookie: neighbour, body: { farm_id: 1 } })).status, 403, 'not the neighbour\'s holding')
assert.equal((await call(`/api/wildlife/rescue-links/${id}/revoke`, { cookie: neighbour, body: { farm_id: 2 } })).status, 404, 'nor through their own')
assert.equal((await call(`/api/wildlife/rescue/${token}`)).status, 200, 'still open')
assert.equal((await call(`/api/wildlife/rescue-links/${id}/revoke`, { cookie: owner, body: { farm_id: 1 } })).status, 200)
assert.equal((await call(`/api/wildlife/rescue/${token}`)).status, 403, 'an ended link reads nothing')
assert.equal((await call(`/api/wildlife/rescue/${token}/confirm`, { body: { pin_id: 'fawn-2', volunteer: 'Max' } })).status, 400, 'and confirms nothing')

// 5. A grant for one field shares that field's finds, and ends that field's links only.
seed.exec(`
  INSERT INTO users(id, name, email, password, email_verified_at) VALUES
    (3, 'Meadow helper', 'meadow@farm.test', 'x', '2026-01-01 00:00:00'),
    (4, 'Paddock helper', 'paddock@farm.test', 'x', '2026-01-01 00:00:00');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (3, 1, 'Paddock', 'paddock', 'grass', 5);
`)
for (const [email, fieldId] of [['meadow@farm.test', 1], ['paddock@farm.test', 3]] as const)
  assert(grantFarmTeamAccess({ farmId: 1, email, displayName: email, role: 'co_manager', fieldIds: [fieldId], invitedByUserId: 1 }).ok)
const [meadow, paddock] = [await cookieFor(3), await cookieFor(4)]
const shared = await call('/api/wildlife/rescue-links', { cookie: meadow, body: { field_id: 1, pins } })
assert.equal(shared.status, 201)
const link = shared.body.data as { token: string, id: string }
const revoke = async (cookie: string, linkId: string, body: Record<string, unknown> = {}) => {
  // Every refusal carries its own request ID; the rest must not differ.
  const { status, body: { request_id: _requestId, ...answer } } = await call(`/api/wildlife/rescue-links/${linkId}/revoke`, { cookie, body })
  return { status, body: answer }
}
const outOfReach = await revoke(paddock, link.id)
const unknown = await revoke(paddock, 'no-such-link')
assert.deepEqual([outOfReach.status, outOfReach.body], [404, { ok: false }], 'a grant for another field cannot end it')
assert.deepEqual([unknown.status, unknown.body], [outOfReach.status, outOfReach.body], 'and cannot tell it from no link at all')
assert.equal((await call(`/api/wildlife/rescue/${link.token}`)).status, 200, 'still open')
assert.equal((await revoke(meadow, link.id, { farm_id: 1 })).status, 200, 'whoever shared it can end it')
assert.equal((await call(`/api/wildlife/rescue/${link.token}`)).status, 403)

console.log(JSON.stringify({ oracle: 'rescue-links', create: true, show: true, confirm: true, revoke: true }))
