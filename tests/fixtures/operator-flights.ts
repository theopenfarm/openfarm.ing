import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { scheduleFlight } from '../../app/Support/flight-scheduling'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const user = await db.insertInto('users').values({ name: 'Flight farmer', email: 'flight-farmer@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)

async function holding(name: string): Promise<{ farmId: number, fieldId: number, missionId: number, key: string }> {
  const farm = await db.insertInto('farms').values({ user_id: Number(user!.id), name, slug: name.toLowerCase(), hectares: 40 }).returning(['id']).executeTakeFirst()
  const farmId = Number(farm?.id)
  const field = await db.insertInto('fields').values({ farm_id: farmId, name: `${name} field`, slug: `${name.toLowerCase()}-field`, crop: 'Wheat', hectares: 10, status: 'active' }).returning(['id']).executeTakeFirst()
  const fieldId = Number(field?.id)
  const flight = await scheduleFlight(farmId, fieldId, 'field-mapping', 'Booked by the fixture') as { id?: number } | null
  assert(flight?.id, `a flight is booked on ${name}`)
  const { plaintext } = createFarmApiKey({ farmId, userId: Number(user!.id), label: 'Operator', scopes: ['flights:write'] })
  return { farmId, fieldId, missionId: Number(flight.id), key: plaintext }
}

async function call(method: 'GET' | 'POST', path: string, key: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number, json: any }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method,
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }))
  assert(response instanceof Response)
  return { status: response.status, json: await response.json().catch(() => null) }
}

const count = async (table: 'detections' | 'treatment_maps', missionId: number) => (await db.selectFrom(table).select(['id']).where('mission_id', '=', missionId).execute()).length
const missionOf = (id: number) => db.selectFrom('missions').select(['status', 'hectares_covered', 'flown_at']).where('id', '=', id).executeTakeFirst()

const home = await holding('Home')
const other = await holding('Other')
const path = `/api/operator/flights/${home.missionId}/results`
const finding = (confidence: number) => ({ kind: 'weed', label: 'Creeping thistle', confidence, severity: 'medium', area_m2: 38, x: 0.42, y: 0.17 })
const flown = {
  outcome: 'complete', flown_at: '2026-04-18T06:40:00.000Z', hectares_covered: 9.5, duration_minutes: 21,
  findings: [finding(0.91), finding(0.6), finding(0.59)],
  treatment_map: { product: 'Herbicide', rate_per_hectare: 140, treated_hectares: 1.2, zones: [{ x: 0.4, y: 0.1, w: 0.1, h: 0.1, rate: 140 }] },
}

// 1. Only a key with the scope, and only for its own holding.
assert.equal((await call('GET', '/api/operator/flights', null)).status, 401)
const wrongScope = createFarmApiKey({ farmId: home.farmId, userId: Number(user.id), label: 'Reader', scopes: ['fleet:read'] }).plaintext
assert.equal((await call('POST', path, wrongScope, flown)).status, 403)
assert.equal((await call('POST', path, other.key, flown)).status, 404, 'another holding\'s flight is not there')
const listed = await call('GET', '/api/operator/flights', home.key)
assert.equal(listed.status, 200)
assert.deepEqual(listed.json.data.map((f: any) => [f.id, f.field.name, f.status]), [[home.missionId, 'Home field', 'scheduled']])

// 2. One wrong value refuses the whole report, and names it.
for (const [change, message] of [
  [{ findings: [finding(0.9), { ...finding(0.9), confidence: '0.9' }] }, 'findings[1].confidence'],
  [{ findings: undefined }, 'findings'],
  [{ hectares_covered: undefined }, 'hectares_covered'],
  [{ flown_at: '2026-04-18' }, 'flown_at'],
  [{ flown_at: '2999-01-01T00:00:00.000Z' }, 'flown_at'],
  [{ outcome: 'done' }, 'outcome'],
  [{ outcome: 'failed' }, 'Only a completed flight'],
  [{ treatment_map: { ...flown.treatment_map, treated_hectares: 11 } }, 'treated_hectares'],
] as const) {
  const refused = await call('POST', path, home.key, { ...flown, ...change })
  assert.equal(refused.status, 422, message)
  assert(String(refused.json?.message).includes(message), `${message}: ${refused.json?.message}`)
}
assert.equal((await missionOf(home.missionId))?.status, 'scheduled')

// 3. A write that fails part-way leaves the flight open and nothing behind.
await db.unsafe(`CREATE TRIGGER refuse_map BEFORE INSERT ON treatment_maps BEGIN SELECT RAISE(ABORT, 'refused by fixture'); END`)
assert((await call('POST', path, home.key, flown)).status >= 500)
assert.equal((await missionOf(home.missionId))?.status, 'scheduled')
assert.equal(await count('detections', home.missionId), 0)
await db.unsafe('DROP TRIGGER refuse_map')

// 4. The report lands whole; the unsure finding waits for a person.
const retry = { 'Idempotency-Key': 'flight-results-0001' }
const saved = await call('POST', path, home.key, flown, retry)
assert.equal(saved.status, 200, JSON.stringify(saved.json))
assert.deepEqual([saved.json.data.findings, saved.json.data.forReview], [3, 1])
const mission = await missionOf(home.missionId)
assert.deepEqual([mission?.status, Number(mission?.hectares_covered), mission?.flown_at], ['complete', 9.5, flown.flown_at])
const statuses = (await db.selectFrom('detections').select(['confidence', 'status', 'farm_id', 'field_id']).where('mission_id', '=', home.missionId).orderBy('id', 'asc').execute())
assert.deepEqual(statuses.map(row => [Number(row.confidence), row.status, Number(row.farm_id), Number(row.field_id)]), [
  [0.91, 'open', home.farmId, home.fieldId], [0.6, 'open', home.farmId, home.fieldId], [0.59, 'review', home.farmId, home.fieldId],
])
const map = await db.selectFrom('treatment_maps').select(['status', 'field_hectares', 'approval_snapshot']).where('mission_id', '=', home.missionId).executeTakeFirst()
assert.deepEqual([map?.status, Number(map?.field_hectares), map?.approval_snapshot ?? null], ['ready', 10, null], 'the map waits for the farmer')

// The farmer sees which one is unsure, on the web and in the apps, and confirms it.
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const cookie = `${authCookieName()}=${String(session.token)}`
const nativeRows = async () => {
  const response = await serverResponse(new Request(`http://localhost/api/native/dashboard?farm_id=${home.farmId}`, { headers: { Accept: 'application/json', Cookie: cookie } }))
  assert(response instanceof Response)
  const body = await response.json() as { detections: Array<{ id: number, status: string, needsReview: boolean }> }
  return body.detections.sort((a, b) => a.id - b.id)
}
const before = await nativeRows()
assert.deepEqual(before.map(row => [row.status, row.needsReview]), [['open', false], ['open', false], ['open', true]])
const confirmed = await serverResponse(new Request('http://localhost/api/dashboard/detection', {
  method: 'POST',
  headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Cookie': cookie, 'Origin': 'http://localhost', 'Sec-Fetch-Site': 'same-origin' },
  body: new URLSearchParams({ farm_id: String(home.farmId), detection_id: String(before[2]!.id), intent: 'confirm' }).toString(),
}))
assert(confirmed instanceof Response)
assert.equal(confirmed.status, 303)
assert.match(String(confirmed.headers.get('location')), /ok=confirmed/)
assert.equal((await db.selectFrom('detections').select(['status']).where('id', '=', before[2]!.id).executeTakeFirst())?.status, 'confirmed')
assert.deepEqual((await nativeRows()).map(row => [row.status, row.needsReview]), [['open', false], ['open', false], ['open', false]])

// 5. A retry is answered from the first report; a second report is refused.
assert.equal((await call('POST', path, home.key, flown, retry)).status, 200)
assert.equal((await call('POST', path, home.key, flown)).status, 409)
assert.equal(await count('detections', home.missionId), 3)
assert.deepEqual((await call('GET', '/api/operator/flights', home.key)).json.data, [])

// 6. A flight that did not happen is closed too, so the next one can be booked.
const cancelled = await call('POST', `/api/operator/flights/${other.missionId}/results`, other.key, { outcome: 'weather_cancelled', flown_at: '2026-04-18T06:40:00.000Z', summary: 'Wind 14 m/s' })
assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json))
assert(await scheduleFlight(other.farmId, other.fieldId, 'field-mapping', 'Booked again'))

console.log(JSON.stringify({ oracle: 'operator-flights', scoped: true, atomic: true, review: true, idempotent: true }))
