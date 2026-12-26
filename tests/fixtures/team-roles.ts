import type { FarmTeamRole } from '../../app/Support/team/access'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { assignRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { mail, onMailSent } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import SendTeamInvitation from '../../app/Jobs/SendTeamInvitation'
import { publishHoldingEvent } from '../../app/Support/realtime/stream-hub'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

// The owner has two holdings. Everyone else is invited to the first only; the
// field manager co-manages one of its two fields; the neighbour has their own.
// Staff hold the administrator role and nothing on any holding.
const people = ['owner', 'co_manager', 'agronomist', 'contractor', 'night_watch', 'field_manager', 'neighbour', 'staff'] as const
type Person = typeof people[number]
const seed = new Database(privateDatabase, { readwrite: true })
people.forEach((name, i) => seed.run('INSERT INTO users(id, name, email, password, email_verified_at) VALUES (?, ?, ?, \'x\', \'2026-01-01 00:00:00\')', [i + 1, name, `${name}@farm.test`]))
seed.exec(`
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, 1, 'Hill farm', 'hill'), (3, 7, 'Next door', 'next-door');
  INSERT INTO fields(id, uuid, farm_id, name, slug, crop, hectares, status) VALUES (1, 'f1', 1, 'Paddock', 'paddock', 'grass', 8, 'active'), (2, 'f2', 1, 'Meadow', 'meadow', 'grass', 5, 'active'), (3, 'f3', 2, 'Top', 'top', 'grass', 8, 'active');
  INSERT INTO herds(id, farm_id, field_id, name, slug, species, status) VALUES (1, 1, 1, 'Mob', 'mob', 'cattle', 'grazing');
`)
const mission = seed.prepare('INSERT INTO missions(id, uuid, farm_id, field_id, purpose, status) VALUES (?, ?, ?, ?, ?, \'scheduled\')')
const detection = seed.prepare('INSERT INTO detections(id, uuid, mission_id, farm_id, field_id, kind, label, severity, status, confidence, area_m2) VALUES (?, ?, ?, ?, ?, \'weed\', \'Dock\', \'low\', \'open\', 0.9, 4)')
for (const [id, farm, field] of [[1, 1, 1], [2, 1, 2], [3, 2, 3]] as const) {
  mission.run(id, `m${id}`, farm, field, 'field-mapping')
  detection.run(id, `d${id}`, id, farm, field)
}
for (const role of ['co_manager', 'agronomist', 'contractor', 'night_watch'] as FarmTeamRole[])
  assert(grantFarmTeamAccess({ farmId: 1, email: `${role}@farm.test`, displayName: role, role, invitedByUserId: 1 }).ok)
assert(grantFarmTeamAccess({ farmId: 1, email: 'field_manager@farm.test', displayName: 'Field manager', role: 'co_manager', fieldIds: [1], invitedByUserId: 1 }).ok)

seed.run('INSERT OR IGNORE INTO roles(name, guard_name) VALUES (\'admin\', \'web\')')
await assignRole({ id: people.indexOf('staff') + 1 }, 'admin')

const cookies = new Map<Person, string>()
const tokens = new Map<Person, string>()
for (const [i, name] of people.entries()) {
  const token = String((await Auth.loginUsingId(i + 1))!.token)
  tokens.set(name, token)
  cookies.set(name, `${authCookieName()}=${token}`)
  // New keys and grants ask who is at the keyboard. Everybody here just said.
  noteCredentialCheck(token, i + 1)
}

async function send(who: Person, path: string, body?: Record<string, unknown>, accept = 'application/json'): Promise<Response> {
  const headers: Record<string, string> = { 'Accept': accept, 'Origin': 'http://localhost', 'Cookie': cookies.get(who)! }
  if (body)
    headers['Content-Type'] = 'application/json'
  const response = await serverResponse(new Request(`http://localhost${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }))
  assert(response instanceof Response)
  return response
}
const status = async (...args: Parameters<typeof send>) => (await send(...args)).status

/** Every person's status for the same request, checked against who should be let in. */
async function matrix(label: string, path: string, body: Record<string, unknown> | undefined, allowed: Person[], ok = 200, refused = 403) {
  for (const who of people) {
    const expected = allowed.includes(who) ? ok : refused
    assert.equal(await status(who, path, body), expected, `${label}: ${who}`)
  }
}

// What each role may read and do on the holding they were invited to.
await matrix('security overview', '/api/security?farm=1', undefined, ['owner', 'co_manager', 'night_watch', 'staff'])
await matrix('security mode', '/api/security/mode', { farm_id: 1, mode: 'night_armed' }, ['owner', 'co_manager'])
await matrix('delivery pass', '/api/security/passes', { farm_id: 1, label: 'Feed lorry', identifier: 'RO-AB 1' }, ['owner', 'co_manager'], 201)
await matrix('calendar', '/api/calendar/holding.ics?farm=1', undefined, ['owner', 'co_manager'])
await matrix('sustainability', '/api/sustainability?farm=1', undefined, ['owner', 'co_manager', 'agronomist', 'staff'])
await matrix('compliance archive', '/api/compliance/export?farm=1', undefined, ['owner', 'co_manager', 'staff'])
await matrix('register export', '/api/herding/register-export?farm=1', undefined, ['owner', 'co_manager', 'staff'])
await matrix('new field', '/api/dashboard/fields', { farm_id: 1, name: 'New parcel', crop: 'Rye', hectares: 3 }, ['owner', 'co_manager'], 201)
await matrix('new herd', '/api/dashboard/herds', { farm_id: 1, name: 'Heifers', head_count: 12 }, ['owner', 'co_manager'], 201)
await matrix('team list', '/api/team?farm=1', undefined, ['owner'])
await matrix('team grant', '/api/team/grants', { farm_id: 1, email: 'new@farm.test', role: 'contractor' }, ['owner'], 201)
await matrix('API key', '/api/account/api-keys', { farm_id: 1, label: 'FMIS', scopes: 'fmis:read' }, ['owner'], 201)
await matrix('holding profile', '/api/account/farm', { farm_id: 1, region: 'Bavaria' }, ['owner'])
await matrix('spray journal', '/api/compliance/spray-journal?farm=1', undefined, ['owner', 'co_manager', 'agronomist', 'contractor', 'staff'])
await matrix('flight recorder', '/api/fleet/blackbox?farm=1', undefined, ['owner', 'co_manager', 'contractor', 'staff'])
await matrix('herding log', '/api/herding?farm=1', undefined, ['owner', 'co_manager', 'staff'])
await matrix('herding archive', '/api/herding/export?farm=1', undefined, ['owner', 'co_manager', 'staff'])
await matrix('audit trail', '/api/account/security-audit?farm=1', undefined, ['owner'])

// A warning to the neighbours: from a confirmed address and a holding that is
// not brand new. A neighbour can report it, only the publisher takes it back.
seed.exec(`UPDATE farms SET created_at = '${new Date().toISOString()}'; UPDATE fields SET latitude = 52.1, longitude = 5.2 WHERE farm_id = 1;`)
seed.exec(`INSERT INTO fields(id, uuid, farm_id, name, slug, crop, hectares, status, latitude, longitude) VALUES (9, 'f9', 3, 'Edge', 'edge', 'grass', 8, 'active', 52.11, 5.21);`)
const warning = { farm_id: 1, category: 'predator_sighting', severity: 'warning', summary: 'Wolf at the wood.' }
await matrix('warning from a new holding', '/api/security/regional-advisory', warning, [])
seed.exec('UPDATE farms SET created_at = \'2026-01-01 00:00:00\'')
await matrix('regional warning', '/api/security/regional-advisory', warning, ['owner', 'co_manager'], 201)
const nearby = async () => ((await (await send('neighbour', '/api/security/regional-advisory?lat=52.1&lon=5.2')).json()) as { data?: { advisories: { advisoryId: string }[] } }).data!.advisories
const [spotted] = await nearby()
assert(spotted, 'the neighbour sees it')
const act = (who: Person, op: string, farm_id: number, id = spotted.advisoryId) => status(who, `/api/security/regional-advisory/${id}/action`, { farm_id, op })
assert.equal(await act('agronomist', 'remove', 1), 403)
assert.equal(await act('neighbour', 'remove', 3), 404, 'not theirs to take back')
assert.equal(await act('owner', 'report', 1), 404, 'nobody reports their own')
assert.equal(await act('neighbour', 'explode', 3), 422)
assert.equal(await act('neighbour', 'report', 3), 200)
assert.equal(await act('owner', 'remove', 1), 200)
assert(!(await nearby()).some(item => item.advisoryId === spotted.advisoryId))
seed.exec('DELETE FROM fields WHERE id = 9')

// Everybody who works on the holding may listen. What each hears follows their role,
// and a grant for some fields does not reach what concerns the whole holding.
const hears: Record<Person, string[] | null> = {
  owner: ['incident.created', 'herd_move.completed', 'flight.completed', 'tree.shipped', 'something.new'],
  co_manager: ['incident.created', 'herd_move.completed', 'flight.completed', 'tree.shipped'],
  agronomist: [],
  contractor: ['flight.completed'],
  night_watch: ['incident.created'],
  field_manager: [],
  neighbour: null,
  staff: ['incident.created', 'herd_move.completed', 'flight.completed'],
}
for (const [i, who] of people.entries()) {
  const stream = await send(who, '/api/stream/holding?farm=1')
  assert.equal(stream.status, hears[who] ? 200 : 403, `stream: ${who}`)
  if (!hears[who])
    continue
  for (const event of ['incident.created', 'herd_move.completed', 'flight.completed', 'tree.shipped', 'something.new'])
    publishHoldingEvent(1, event, { farmId: 1 })
  publishHoldingEvent(1, 'notification.created', { readers: { [i + 1]: { title: 'Only for you' } } })
  const reader = stream.body!.getReader()
  const decoder = new TextDecoder()
  let heard = ''
  while (!heard.includes('Only for you'))
    heard += decoder.decode((await reader.read()).value)
  await reader.cancel()
  const names = [...heard.matchAll(/^event: (.+)$/gm)].map(match => match[1]!).filter(name => /^(?:incident|herd_move|flight|tree|something)\./.test(name))
  assert.deepEqual(names, hears[who], `heard on the stream: ${who}`)
  assert(!heard.includes('"readers"'), 'who else was told stays private')
}

// Staff read every holding, leave no write behind, and the owner can tell.
for (const farm of [1, 2, 3]) {
  const seen = await (await send('staff', `/api/native/dashboard?farm_id=${farm}`)).json() as Record<string, any>
  assert.equal(seen.farm?.name, ['Home farm', 'Hill farm', 'Next door'][farm - 1], `staff see holding ${farm}`)
  assert.equal(await status('staff', `/api/herding?farm=${farm}`), 200, `staff see the herding of holding ${farm}`)
}
assert.equal(await status('staff', '/api/herding'), 403, 'staff name the holding they look at')
assert.equal(await status('staff', '/api/native/detections/1', { intent: 'treated' }), 403)
assert.equal(await status('staff', '/api/native/flights/1/cancel', {}), 403)
assert.equal(await status('staff', '/api/native/flights', { purpose: 'field-mapping', field_id: 1 }), 403)
assert.equal(await status('staff', '/api/security/readiness-drill', { farm_id: 1 }), 403, 'a role that reads may run the drill, staff may not')
assert.equal(await status('staff', '/api/security/lone-worker', { farm_id: 1, operation: 'list' }), 403)
const visits = listHoldingAudit(1).filter(entry => entry.action === 'staff_view')
assert.deepEqual(visits.map(entry => entry.actor), ['staff:8'], 'one note a day, however many pages')
seed.run('UPDATE users SET email_verified_at = NULL WHERE id = 8')
assert.equal(await status('staff', '/api/security?farm=1'), 403, 'an address nobody proved gives no staff view')
seed.run('UPDATE users SET email_verified_at = \'2026-01-01 00:00:00\' WHERE id = 8')

// A grant for one field reaches that field's records and no other's.
const detectionStatus = (id: number) => (seed.query('SELECT status FROM detections WHERE id = ?').get(id) as { status: string }).status
assert.equal(await status('field_manager', '/api/native/detections/1', { intent: 'treated' }), 200, 'their own field')
assert.equal(await status('field_manager', '/api/native/detections/2', { intent: 'treated' }), 404, 'another field of the same holding')
assert.equal(await status('agronomist', '/api/native/detections/2', { intent: 'dismiss' }), 200, 'the agronomist triages the whole holding')
assert.equal(await status('contractor', '/api/native/detections/1', { intent: 'reopen' }), 403, 'the contractor reads only')
assert.equal(await status('co_manager', '/api/native/detections/3', { intent: 'treated' }), 404, 'a holding they were not invited to')
assert.deepEqual([1, 2, 3].map(detectionStatus), ['treated', 'dismissed', 'open'])
const bulk = await (await send('field_manager', '/api/dashboard/detections/bulk', { farm_id: 1, intent: 'reopen', detection_ids: [1, 2] })).json() as Record<string, unknown>
assert.deepEqual([bulk.updated, bulk.skipped], [1, 1], 'a bulk change skips the fields outside the grant')
const exported = await (await send('field_manager', '/api/dashboard/detections/export?farm=1')).text()
assert.match(exported, /Paddock/)
assert.doesNotMatch(exported, /Meadow/, 'the export leaves the other field out')

assert.equal(await status('field_manager', '/api/dashboard/fields/1', { crop: 'clover' }), 200)
assert.equal(await status('field_manager', '/api/dashboard/fields/2', { crop: 'clover' }), 404)
assert.equal(await status('field_manager', '/api/native/flights/2/cancel', {}), 404)
assert.equal(await status('contractor', '/api/native/flights/1/cancel', {}), 403)
assert.equal(await status('field_manager', '/api/native/flights/1/cancel', {}), 200)
assert.equal(await status('field_manager', '/api/native/flights', { purpose: 'field-mapping', field_id: 2 }), 404)
assert.equal(await status('field_manager', '/api/native/flights', { purpose: 'field-mapping', field_id: 1 }), 200)
assert.equal(await status('field_manager', '/api/native/capabilities', { farm_id: 1, slug: 'field-mapping', intent: 'enable' }), 403, 'one field does not set the whole holding')
assert.equal(await status('field_manager', '/api/native/capabilities', { farm_id: 1, slug: 'field-mapping', intent: 'enable', field_id: 1 }), 200)

// The console's own forms take the same path.
const formTo = async (who: Person, path: string, body: Record<string, unknown>) => (await send(who, path, body, 'text/html')).headers.get('location')
assert.equal(await formTo('co_manager', '/api/dashboard/flight-cancel', { farm_id: 1, flight_id: 2 }), '/dashboard/flights?ok=cancelled&farm=1')
assert.equal(await formTo('co_manager', '/api/dashboard/flight', { farm_id: 1, field_id: 2, purpose: 'field-mapping' }), '/dashboard/flights?ok=scheduled&farm=1')
assert.equal(await formTo('agronomist', '/api/dashboard/detection', { farm_id: 1, detection_id: 1, intent: 'dismiss' }), '/dashboard/detections?ok=dismissed&farm=1')
assert.equal(await formTo('co_manager', '/api/dashboard/capability', { farm_id: 1, slug: 'field-mapping', intent: 'enable' }), '/dashboard/capabilities?ok=active&farm=1')
assert.equal(await formTo('agronomist', '/api/dashboard/capability', { farm_id: 1, slug: 'field-mapping', intent: 'enable' }), '/dashboard?e=noholding')

// The pages offer that person what the forms would accept, and nothing else.
const page = async (who: Person, path: string) => renderPage(path, { token: tokens.get(who)!, query: 'farm=1' })
const flightsPage = await page('field_manager', 'dashboard/flights')
assert(flightsPage.includes('action="/api/dashboard/flight"') && flightsPage.includes('Paddock') && !flightsPage.includes('Meadow'))
const fieldsPage = await page('field_manager', 'dashboard/fields')
assert(fieldsPage.includes('action="/api/dashboard/fields/1"') && !fieldsPage.includes('action="/api/dashboard/fields/2"') && !fieldsPage.includes('action="/api/dashboard/fields"'))
const capabilitiesPage = await page('field_manager', 'dashboard/capabilities')
const scopes = [...capabilitiesPage.matchAll(/name="field_id" value="([^"]+)"/g)].map(match => match[1])
assert.deepEqual(scopes, ['1'], 'only the capability of their own field can be changed')
assert.equal(await formTo('field_manager', '/api/dashboard/seasons', { farm_id: 1, field_id: 1, year: 2026, crop: 'Clover' }), '/dashboard/seasons?farm=1&ok=saved')
assert.equal(await formTo('field_manager', '/api/dashboard/seasons', { farm_id: 1, field_id: 2, year: 2026, crop: 'Clover' }), '/dashboard/seasons?farm=1&e=notfound')

// A herd named with another holding is not found, and a stop still reaches its drive.
assert.equal(await status('owner', '/api/herding/plan', { farm_id: 2, herd_id: 1, to_field_id: 2 }), 404)
assert.equal(await status('owner', '/api/herding/plan', { farm_id: 3, herd_id: 1, to_field_id: 2 }), 403)
assert.equal(await status('owner', '/api/herding/preflight', { farm_id: 2, herd_id: 1 }), 404)
seed.exec("INSERT INTO herd_moves(id, uuid, farm_id, herd_id, from_field_id, to_field_id, status) VALUES (1, 'hm1', 1, 1, 1, 2, 'planned')")
for (const step of ['authorise', 'reject', 'start', 'complete'])
  assert.equal(await status('owner', `/api/herding/1/${step}`, { farm_id: 3 }), 403, step)
assert.equal((seed.query('SELECT status FROM herd_moves WHERE id = 1').get() as { status: string }).status, 'planned')

// The fleet of the holding that was asked for, for those who may read it.
seed.exec("INSERT INTO drones(id, uuid, farm_id, callsign, model, payload) VALUES (1, 'dr1', 1, 'Dock one', 'M3', 'rgb'), (2, 'dr2', 2, 'Dock two', 'M3', 'rgb')")
const fleet = async (who: Person, query: string) => ((await (await send(who, `/api/fleet/summary${query}`)).json()) as { data?: { assets: unknown[] } }).data?.assets.length
assert.deepEqual([await fleet('owner', ''), await fleet('owner', '?farm=1'), await fleet('contractor', '?farm=1'), await fleet('neighbour', '')], [2, 1, 1, 0])
await matrix('fleet summary', '/api/fleet/summary?farm=1', undefined, ['owner', 'co_manager', 'contractor', 'staff'])

// The native app shows a shared holding, and only the parts the role reads.
type NativeBody = Record<string, any>
const native = async (who: Person) => await (await send(who, '/api/native/dashboard?farm_id=1')).json() as NativeBody
const coManager = await native('co_manager')
assert.equal(coManager.farm.name, 'Home farm')
assert(coManager.security && coManager.fields.length >= 2)
const watch = await native('night_watch')
assert(watch.security, 'the night watch reads security')
assert.deepEqual([watch.fields, watch.flights, watch.detections, watch.capabilities, watch.herdingMoves], [[], [], [], [], []], 'and nothing about the crops')
const agronomist = await native('agronomist')
assert.equal(agronomist.security, null, 'the agronomist does not read security')
assert.deepEqual((await native('field_manager')).fields.map((f: { name: string }) => f.name), ['Paddock'])
assert.equal(await status('neighbour', '/api/native/dashboard?farm_id=1'), 403, 'another holding is refused, not swapped for their own')

// A holding named badly, or twice, is refused before anything happens: it
// never stands for the first holding.
const modes = () => seed.query('SELECT farm_id, security_mode FROM perimeter_zones ORDER BY farm_id').all()
const before = modes()
for (const farm_id of ['2x', '0', -1, 1.5, '1e0', true, [2], { id: 2 }]) {
  assert.equal(await status('owner', '/api/security/mode', { farm_id, mode: 'harvest_rush' }), 422, `mode: farm_id ${JSON.stringify(farm_id)}`)
  assert.equal(await status('owner', '/api/account/api-keys', { farm_id, label: 'x' }), 422, `API key: farm_id ${JSON.stringify(farm_id)}`)
}
assert.equal(await status('owner', '/api/security/mode?farm=2', { farm_id: 1, mode: 'harvest_rush' }), 422, 'the address and the body disagree')
assert.equal(await status('owner', '/api/security/mode', { farm_id: 3, mode: 'harvest_rush' }), 403, 'a neighbour\'s holding')
assert.deepEqual(modes(), before, 'no mode changed')
for (const path of ['/api/security?farm=2x', '/api/calendar/holding.ics?farm=2x', '/api/sustainability?farm=2x', '/api/compliance/export?farm=2x', '/api/native/dashboard?farm=2x', '/api/dashboard/detections/export?farm=2x', '/api/stream/holding?farm=2x', '/api/security/island-snapshot?farm=2x', '/api/herding?farm=2x', '/api/herding/export?farm=2x', '/api/compliance/spray-journal?farm=2x', '/api/fleet/blackbox?farm=2x'])
  assert.equal(await status('owner', path), 422, path)
assert.equal(await status('owner', '/api/security/lone-worker?farm=2x', { operation: 'start' }), 422, 'the shared API-key resolver refuses it too')
assert.equal(await status('night_watch', '/api/security'), 200, 'with none named, the holding the role covers is used')

// Whoever works on the holding runs the safety timer for their own shift, also
// when they were invited to one field. Nobody ends a colleague's.
const lone = async (who: Person, body: Record<string, unknown>) => {
  const response = await send(who, '/api/security/lone-worker', { farm_id: 1, ...body })
  return { status: response.status, data: (await response.json() as NativeBody).data }
}
const shift = { operation: 'start', taskType: 'remote_pasture_fencing', locationLabel: 'Hill paddock', ropsAndPtoChecked: true }
const members = ['owner', 'co_manager', 'agronomist', 'contractor', 'night_watch', 'field_manager'] as const
const shifts = new Map<Person, string>()
for (const who of members) {
  const started = await lone(who, shift)
  assert.equal(started.status, 201, `${who} starts a timer`)
  shifts.set(who, started.data.id)
}
assert.equal((await lone('neighbour', shift)).status, 403, 'someone who does not work here')
for (const who of members) {
  const seen = (await lone(who, { operation: 'list' })).data.sessions.map((s: { id: string }) => s.id)
  const everyone = ['owner', 'co_manager', 'night_watch'].includes(who)
  assert.deepEqual([...seen].sort(), (everyone ? [...shifts.values()] : [shifts.get(who)]).sort(), `${who} sees ${everyone ? 'everyone' : 'their own'}`)
  assert.equal((await lone(who, { operation: 'check_overdue' })).status, ['owner', 'co_manager'].includes(who) ? 200 : 403, `${who}: everyone's overdue timers`)
}
assert.equal((await lone('contractor', { operation: 'close', sessionId: shifts.get('agronomist') })).status, 403)
assert.equal((await lone('contractor', { operation: 'close', sessionId: shifts.get('agronomist'), ownerOverride: true })).status, 403)
assert.equal((await lone('contractor', { operation: 'check_in', sessionId: shifts.get('agronomist') })).status, 403)
for (const who of members) {
  assert.equal((await lone(who, { operation: 'check_in', sessionId: shifts.get(who) })).status, 200, `${who} checks in`)
  assert.equal((await lone(who, { operation: 'end', sessionId: shifts.get(who) })).status, 200, `${who} ends it`)
}
// The overview page posts the same as a form, and says how it went.
assert.equal(await formTo('contractor', '/api/security/lone-worker', { farm_id: 1, ...shift }), '/dashboard?ok=solo_started&farm=1')
assert.equal(await formTo('contractor', '/api/security/lone-worker', { farm_id: 1, ...shift, ropsAndPtoChecked: undefined }), '/dashboard?e=solo_start&farm=1')
assert.equal(await formTo('contractor', '/api/security/lone-worker', { farm_id: 1, operation: 'close', sessionId: 'gone' }), '/dashboard?e=solo&farm=1')
assert.equal(await formTo('neighbour', '/api/security/lone-worker', { farm_id: 1, ...shift }), '/dashboard?e=noholding')

// An invitation says exactly what it gives: a value that cannot be read is
// refused, never widened to every field or to access without an end date.
const invite = (extra: Record<string, unknown>) => send('owner', '/api/team/grants', { farm_id: 1, email: 'helper@farm.test', role: 'agronomist', ...extra })
const grants = async () => ((await (await send('owner', '/api/team?farm=1')).json()) as { grants: Array<{ id: string, email: string, role: string, fieldIds: number[] | null, expiresAt: string | null, revokedAt: string | null }> }).grants.filter(g => g.email === 'helper@farm.test')
for (const extra of [{ field_ids: ['abc'] }, { field_ids: [1, 'abc'] }, { field_ids: '1,,2' }, { field_ids: [] }, { field_ids: [1.5] }, { field_ids: { id: 1 } }, { field_ids: [3] }, { valid_days: 0.5 }, { valid_days: 'soon' }, { valid_days: -1 }, { valid_days: 366 }, { valid_days: true }])
  assert.equal((await invite(extra)).status, 422, JSON.stringify(extra))
assert.deepEqual(await grants(), [], 'nothing was granted')

// Sending the same invitation twice renews it; one revocation ends it.
assert.equal((await invite({ field_ids: '1, 2', valid_days: 7 })).status, 201)
assert.equal((await invite({ field_ids: [2, 1], valid_days: '14' })).status, 200)
const [first, ...others] = await grants()
assert(first && others.length === 0, 'one grant, not two')
assert.deepEqual([...first.fieldIds!].sort(), [1, 2])
assert(Date.parse(first.expiresAt!) - Date.now() > 13 * 86_400_000, 'the later end date holds')
assert.equal(await status('owner', `/api/team/grants/${first.id}/revoke`, { farm_id: 1 }), 200)
assert.equal(await status('owner', `/api/team/grants/${first.id}/revoke`, { farm_id: 1 }), 404, 'already revoked')

// Different roles are separate grants; "revoke all" ends every one of them.
assert.equal((await invite({})).status, 201)
assert.equal((await invite({ role: 'contractor', field_ids: [1] })).status, 201)
const live = (await grants()).filter(g => !g.revokedAt)
assert.equal(live.length, 2)
assert.equal(await status('owner', `/api/team/grants/${live[0]!.id}/revoke`, { farm_id: 1, all: 1 }), 200)
assert((await grants()).every(g => g.revokedAt), 'no access is left behind')

// A new grant is announced once a day at most, in the mail's own words, and only in the name of a confirmed address.
const announced = () => (seed.query('SELECT payload FROM jobs ORDER BY id').all() as { payload: string }[]).filter(row => row.payload.includes('SendTeamInvitation'))
seed.run('DELETE FROM jobs')
const guest = 'guest@farm.test'
const invitation = await (await send('owner', '/api/team/grants', { farm_id: 1, email: guest, role: 'agronomist', valid_days: 14 })).json() as { invited: boolean, data: { id: string } }
assert.equal(invitation.invited, true)
assert.equal((await (await send('owner', '/api/team/grants', { farm_id: 1, email: guest, role: 'agronomist', valid_days: 30 })).json() as { invited: boolean }).invited, false, 'a renewal is not news')
assert.equal(await status('owner', `/api/team/grants/${invitation.data.id}/revoke`, { farm_id: 1 }), 200)
const again = await (await send('owner', '/api/team/grants', { farm_id: 1, email: guest, role: 'night_watch', valid_days: 14 })).json() as { invited: boolean, data: { id: string } }
assert.equal(again.invited, false, 'revoking and granting again does not send a second mail the same day')
assert.equal(announced().length, 1)
seed.run('UPDATE users SET email_verified_at = NULL WHERE id = 1')
assert.equal((await (await send('owner', '/api/team/grants', { farm_id: 1, email: 'stranger@farm.test', role: 'agronomist' })).json() as { invited: boolean }).invited, false)
seed.run('UPDATE users SET email_verified_at = \'2026-01-01 00:00:00\' WHERE id = 1')

const mailed: { to: string, subject: string, body: string }[] = []
onMailSent(({ message }) => {
  const [to] = [message.to].flat()
  mailed.push({ to: typeof to === 'string' ? to : String(to?.address ?? ''), subject: String(message.subject), body: `${message.text}\n${message.html}` })
})
const deliver = (grantId: string, locale: string) => (SendTeamInvitation.handle as (payload: unknown) => Promise<void>)({ farmId: 1, grantId, inviter: 'owner@farm.test', locale })
await deliver(invitation.data.id, 'en')
assert.equal(mailed.length, 0, 'a revoked grant is not announced')
await deliver(again.data.id, 'de')
assert.equal(mailed[0]!.to, guest)
assert(mailed[0]!.subject.includes('Home farm') && mailed[0]!.body.includes('owner@farm.test') && mailed[0]!.body.includes('Nachtwache'), 'it names the farm, who gave the access and the role')
assert(mailed[0]!.body.includes('/de/register') && !mailed[0]!.body.includes('/de/login'), 'nobody has this address yet, so it says to create an account')
const known = grantFarmTeamAccess({ farmId: 2, email: 'neighbour@farm.test', displayName: 'Neighbour', role: 'agronomist', invitedByUserId: 1 })
assert(known.ok)
await (SendTeamInvitation.handle as (payload: unknown) => Promise<void>)({ farmId: 2, grantId: known.grant.id, inviter: 'owner@farm.test', locale: 'de' })
assert(mailed[1]!.body.includes('/login') && !mailed[1]!.body.includes('/register') && !mailed[1]!.body.includes('/de/'), 'an account holder signs in, and is written to in their own language')

// Work tickets: the co-manager runs them, and a contractor reports the ones issued to their address.
for (const role of ['contractor', 'agronomist'] as FarmTeamRole[])
  assert(grantFarmTeamAccess({ farmId: 1, email: `${role}@farm.test`, displayName: role, role, invitedByUserId: 1 }).ok)
const ticket = { farm_id: 1, contractorName: 'MR Nord', taskKind: 'harvesting', fieldName: 'Paddock', plannedHectares: 12.5, rateEurPerHa: 40 }
await matrix('new ticket', '/api/fleet/contractor-tickets', ticket, ['owner', 'co_manager'], 201)
const issue = async (contractorEmail?: string) => (await (await send('owner', '/api/fleet/contractor-tickets', { ...ticket, contractorEmail })).json() as { data: { ticketId: string } }).data.ticketId
const theirs = await issue(' Contractor@farm.test ')
const unnamed = await issue()
const outcome = (ticketId: string, actualHectares: number) => ({ farm_id: 1, ticketId, actualHectares, geofenceDeclared: true, windDeclared: true })
assert.equal(await status('contractor', '/api/fleet/contractor-tickets/complete', outcome(unnamed, 12.5)), 404, 'not a ticket issued to somebody else')
assert.equal(await status('agronomist', '/api/fleet/contractor-tickets/complete', outcome(theirs, 12.5)), 403)
const slipped = await send('contractor', '/api/fleet/contractor-tickets/complete', outcome(theirs, 1250))
assert.equal(slipped.status, 422)
assert.equal((await slipped.json() as { code: string }).code, 'implausible_area')
assert.equal(await formTo('contractor', '/api/fleet/contractor-tickets/complete', { farm_id: 1, ticket_id: theirs, actual_hectares: '1250', geofence_declared: 'yes', wind_declared: 'yes' }), '/dashboard?farm=1&e=ticket_area')
assert.equal(await formTo('contractor', '/api/fleet/contractor-tickets/complete', { farm_id: 1, ticket_id: theirs, actual_hectares: '12.5', geofence_declared: 'yes', wind_declared: 'yes' }), '/dashboard?farm=1&ok=ticket_completed')
assert.equal(await status('contractor', '/api/fleet/contractor-tickets/review', { farm_id: 1, ticketId: theirs, decision: 'accept' }), 403, 'settling a bill is the farm\'s')
assert.equal(await status('co_manager', '/api/fleet/contractor-tickets/complete', outcome(unnamed, 12.5)), 200)

console.log(JSON.stringify({ oracle: 'team-roles', people: people.length }))
