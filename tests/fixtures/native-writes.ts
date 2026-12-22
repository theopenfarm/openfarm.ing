import assert from 'node:assert/strict'
import process from 'node:process'
import { Auth } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/**
 * What the native apps write, through the real routes with a real bearer
 * token: each call changes the farmer's own row, and the same call for
 * another farmer's row is refused and changes nothing.
 */
async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await db.insertInto(table).values(values).returningAll().executeTakeFirst() as { id?: number } | undefined
  assert(row?.id, `${table} row created`)
  return Number(row.id)
}

async function row(table: string, id: number): Promise<Record<string, unknown>> {
  const found = await db.selectFrom(table).selectAll().where('id', '=', id).executeTakeFirst() as Record<string, unknown> | undefined
  assert(found, `${table} ${id} exists`)
  return found
}

async function farmer(tag: string) {
  const user = await insert('users', { name: `Farmer ${tag}`, email: `native-${tag}@example.test`, password: 'unused-hash' })
  const session = await Auth.loginUsingId(user)
  assert(session)
  return { user, token: String(session.token) }
}

async function holding(owner: number, tag: string) {
  const farm = await insert('farms', { user_id: owner, name: `Holding ${tag}`, slug: `native-${tag}` })
  const field = await insert('fields', { farm_id: farm, name: `Field ${tag}`, slug: `field-${tag}`, crop: 'Wheat', hectares: 4, status: 'active' })
  const mission = await insert('missions', { farm_id: farm, field_id: field, purpose: 'field-mapping', status: 'complete' })
  const detection = await insert('detections', { farm_id: farm, mission_id: mission, field_id: field, kind: 'weed', label: `Finding ${tag}`, severity: 'medium', status: 'open', confidence: 0.81 })
  return { farm, field, detection }
}

const ana = await farmer('ana')
const ben = await farmer('ben')
const nobody = await farmer('no-holding')
const own = await holding(ana.user, 'ana')
const foreign = await holding(ben.user, 'ben')

async function post(path: string, body: Record<string, unknown>, token: string | null = ana.token): Promise<{ status: number, body: any }> {
  const headers = new Headers({ 'Accept': 'application/json', 'Content-Type': 'application/json' })
  if (token)
    headers.set('Authorization', `Bearer ${token}`)
  const response = await serverResponse(new Request(`http://localhost/api/native${path}`, { method: 'POST', headers, body: JSON.stringify(body) }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json() }
}

async function dashboard(headers: Record<string, string> = {}): Promise<{ status: number, body: any }> {
  const response = await serverResponse(new Request('http://localhost/api/native/dashboard', { headers: { Accept: 'application/json', ...headers } }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json() }
}

// Reading: the stored confidence, null where none was recorded, and the demo farm only for a request that sends no sign-in.
const unsure = await insert('detections', { farm_id: own.farm, mission_id: Number((await row('detections', own.detection)).mission_id), field_id: own.field, kind: 'weed', label: 'No confidence', severity: 'low', status: 'open' })
const live = await dashboard({ Authorization: `Bearer ${ana.token}` })
assert.deepEqual([live.status, live.body.mode, live.body.farms.map((farm: any) => farm.id)], [200, 'live', [own.farm]])
assert.deepEqual(live.body.detections.map((item: any) => [item.id, item.confidence]), [[unsure, null], [own.detection, 0.81]])
const refusedSignIns: Record<string, string>[] = [{ Authorization: 'Bearer not-a-token' }, { Authorization: 'Bearer ' }, { Cookie: 'auth-token=not-a-token' }]
for (const headers of refusedSignIns) {
  const refused = await dashboard(headers)
  assert.equal(refused.status, 401, JSON.stringify(headers))
  assert.equal(refused.body.detections, undefined, 'a refused sign-in gets no sample farm')
}
const demo = await dashboard()
assert.deepEqual([demo.status, demo.body.mode], [200, 'demo'])

// Findings: treated, dismissed and reopened, only in the farmer's own holding.
for (const [intent, status] of [['treated', 'treated'], ['reopen', 'open'], ['dismiss', 'dismissed']] as const) {
  const done = await post(`/detections/${own.detection}`, { intent })
  assert.deepEqual([done.status, done.body.status], [200, status])
  assert.equal((await row('detections', own.detection)).status, status)
}
assert.equal((await post(`/detections/${own.detection}`, { intent: 'erase' })).status, 422)
assert.equal((await post(`/detections/${foreign.detection}`, { intent: 'treated' })).status, 404)
assert.equal((await row('detections', foreign.detection)).status, 'open', 'another holding\'s finding is untouched')

// Flights: scheduled once, called off, and neither for another holding.
const scheduled = await post('/flights', { purpose: 'field-mapping', field_id: own.field })
assert.deepEqual([scheduled.status, scheduled.body.status], [200, 'scheduled'])
const flight = await row('missions', scheduled.body.id)
assert.deepEqual([flight.farm_id, flight.field_id, flight.purpose, flight.status], [own.farm, own.field, 'field-mapping', 'scheduled'])
const again = await post('/flights', { purpose: 'field-mapping', field_id: own.field })
assert.deepEqual([again.status, again.body.status, again.body.id], [200, 'already', scheduled.body.id])

assert.equal((await post('/flights', { purpose: 'field-mapping', field_id: foreign.field })).status, 404)
assert.equal((await post('/flights', { purpose: 'no-such-capability', field_id: own.field })).status, 422)
const foreignFlights = await db.selectFrom('missions').selectAll().where('farm_id', '=', foreign.farm).where('status', '=', 'scheduled').execute()
assert.equal(foreignFlights.length, 0, 'no flight reached the other holding')

const bens = await post('/flights', { purpose: 'field-mapping', field_id: foreign.field }, ben.token)
assert.equal(bens.body.status, 'scheduled')
assert.equal((await post(`/flights/${bens.body.id}/cancel`, {})).status, 404)
assert.equal((await row('missions', bens.body.id)).status, 'scheduled', 'another holding\'s flight still flies')
assert.equal((await post(`/flights/${scheduled.body.id}/cancel`, {})).status, 200)
assert.equal((await row('missions', scheduled.body.id)).status, 'cancelled')
assert.equal((await post(`/flights/${scheduled.body.id}/cancel`, {})).status, 404, 'a cancelled flight is not cancelled twice')

// Capabilities: switched on, paused and off, per holding and per field.
const capability = async (farm: number, field: number | null) => (await db.selectFrom('farm_capabilities').selectAll().where('farm_id', '=', farm).where('feature_slug', '=', 'field-mapping').execute() as Record<string, unknown>[]).filter(item => (item.field_id ?? null) === field)
for (const [intent, status, stored] of [['enable', 'active', 'active'], ['pause', 'paused', 'paused'], ['disable', 'off', 'disabled']] as const) {
  const done = await post('/capabilities', { slug: 'field-mapping', intent, field_id: own.field, farm_id: own.farm })
  assert.deepEqual([done.status, done.body.status], [200, status], intent)
  const stores = await capability(own.farm, own.field)
  assert.deepEqual(stores.map(item => item.status), [stored], intent)
}
assert.equal((await post('/capabilities', { slug: 'field-mapping', intent: 'pause' })).status, 422, 'what is off cannot be paused')
assert.equal((await post('/capabilities', { slug: 'field-mapping', intent: 'enable', field_id: foreign.field })).status, 403)
assert.equal((await post('/capabilities', { slug: 'field-mapping', intent: 'enable', farm_id: foreign.farm })).status, 403)
assert.deepEqual([await capability(foreign.farm, null), await capability(foreign.farm, foreign.field)], [[], []], 'nothing was switched on in the other holding')

// No token, a wrong token and an account without a holding change nothing.
const calls = [[`/detections/${own.detection}`, { intent: 'reopen' }], ['/flights', { purpose: 'field-mapping', field_id: own.field }], [`/flights/${bens.body.id}/cancel`, {}], ['/capabilities', { slug: 'field-mapping', intent: 'enable' }]] as const
for (const [path, body] of calls) {
  assert.equal((await post(path, body, null)).status, 401, `${path}: signed out`)
  assert.equal((await post(path, body, 'not-a-token')).status, 401, `${path}: unknown token`)
  assert.equal((await post(path, body, nobody.token)).status, 403, `${path}: no holding`)
}
assert.equal((await row('detections', own.detection)).status, 'dismissed')

console.log(JSON.stringify({ oracle: 'native-writes' }))
process.exit(0)
