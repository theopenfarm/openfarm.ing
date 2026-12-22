import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import type { LonLat } from '../../app/Support/geospatial/parcel-import'
import { fromFieldSpace, toFieldSpace } from '../../app/Support/geospatial/parcel-import'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const user = await db.insertInto('users').values({ name: 'Farmer', email: 'boundary@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const store = new Database(privateDatabase, { readwrite: true })
store.exec(`
  INSERT INTO farms(id, name, slug, user_id) VALUES (1, 'Hill farm', 'hill-farm', ${Number(user.id)});
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Drawn by hand', 'drawn', 'grass', 4);
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count, status) VALUES (1, 1, 1, 'Ewes', 'ewes', 40, 'grazing');
`)

const origin = 'http://localhost'
async function post(path: string, body: Record<string, unknown>, form = false) {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Accept': form ? 'text/html' : 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${session!.token}` },
    body: JSON.stringify({ farm_id: 1, ...body }),
  }))
  assert(response instanceof Response)
  return { status: response.status, location: response.headers.get('location'), body: form ? null : await response.json() as any }
}
const box = (west: number, south: number, east: number, north: number, ...holes: number[][][]) =>
  JSON.stringify({ type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]], ...holes] })
const field = (id: number) => {
  const row = store.query('SELECT hectares, latitude, world_geometry, gates, exclusions FROM fields WHERE id = ?').get(id) as Record<string, any>
  return { ...row, world: JSON.parse(row.world_geometry), gates: JSON.parse(row.gates ?? '[]'), exclusions: JSON.parse(row.exclusions ?? '[]') } as Record<string, any>
}
const near = (actual: LonLat, expected: LonLat) => actual.forEach((value, axis) => assert(Math.abs(value - expected[axis]!) < 1e-9, `${actual} is ${expected}`))

// A surveyed parcel with a pond cut out, a gate and a hand-drawn no-fly area.
const pond = [[10.001, 52.601], [10.0012, 52.601], [10.0012, 52.6012], [10.001, 52.601]]
const imported = await post('/api/dashboard/fields/import-geo', { name: 'North', crop: 'Rye', geometry: box(10, 52.6, 10.004, 52.603, pond) })
assert.equal(imported.status, 201, JSON.stringify(imported.body))
const north = Number((store.query(`SELECT id FROM fields WHERE name LIKE 'North%'`).get() as { id: number }).id)
const before = field(north)
const gate: LonLat = [10.002, 52.6005]
const barn: LonLat[] = [[10.0021, 52.601], [10.0024, 52.601], [10.0022, 52.6013]]
const farGate: LonLat = [10.0039, 52.6029]
const place = (point: LonLat) => toFieldSpace(point, before.world.bbox)
const drawn = await post(`/api/dashboard/fields/${north}`, {
  gates: [gate, farGate].map((point, i) => ({ to_field_id: 1, x: place(point)[0], y: place(point)[1], label: i ? 'Far' : 'Lane' })),
  exclusions: [...before.exclusions, { ring: barn.map(place), label: 'Barn' }],
})
assert.equal(drawn.status, 200, JSON.stringify(drawn.body))

// Why a boundary is not taken, on the page and in the API, with nothing changed.
const held = field(north)
const two = JSON.stringify({ type: 'FeatureCollection', features: [box(10, 52.6, 10.001, 52.601), box(10.002, 52.6, 10.003, 52.601)].map(text => ({ type: 'Feature', properties: {}, geometry: JSON.parse(text) })) })
for (const [geometry, code] of [['', 'empty'], ['{"type":"Polygon"', 'unreadable'], ['{"type":"Point","coordinates":[10,52]}', 'no_polygon'], [two, 'one_only'], [box(10, 52.6, 10.00001, 52.60001), 'too_small'], ['{"type":"Polygon","coordinates":[[[10,52],[10.01,52.01],[10.01,52],[10,52.01],[10,52]]]}', 'crossing']]) {
  const refused = await post(`/api/dashboard/fields/${north}`, { geometry })
  assert.deepEqual([refused.status, refused.body.code], [422, code])
  assert.equal((await post(`/api/dashboard/fields/${north}`, { geometry }, true)).location, `/dashboard/fields?farm=1&e=geo_${code}`)
}
assert.deepEqual(field(north), held)

// Not under a flight that is still to come.
store.exec(`INSERT INTO missions(id, farm_id, field_id, purpose, status) VALUES (1, 1, ${north}, 'scout', 'scheduled')`)
const smaller = box(9.999, 52.599, 10.003, 52.602)
assert.equal((await post(`/api/dashboard/fields/${north}`, { geometry: smaller })).status, 409)
assert.equal((await post(`/api/dashboard/fields/${north}`, { geometry: smaller }, true)).location, '/dashboard/fields?farm=1&e=in_use')
store.exec('DELETE FROM missions')

// The new outline sets the area and middle; what was drawn stays where it is on the ground.
const replaced = await post(`/api/dashboard/fields/${north}`, { geometry: smaller })
assert.equal(replaced.status, 200, JSON.stringify(replaced.body))
const after = field(north)
assert.deepEqual(after.world.bbox, [9.999, 52.599, 10.003, 52.602])
assert.notEqual(after.latitude, before.latitude)
assert(Math.abs(after.hectares - before.hectares) < 0.5 && after.hectares > 8)
const ground = (point: LonLat) => fromFieldSpace(point, after.world.bbox)
assert.deepEqual(after.gates.map((g: any) => g.label), ['Lane'], 'a gate outside the new outline is gone')
near(ground([after.gates[0].x, after.gates[0].y]), gate)
assert.deepEqual(after.exclusions.map((e: any) => e.label), ['Barn'], 'the old pond went with the old outline')
after.exclusions[0].ring.forEach((point: LonLat, i: number) => near(ground(point), barn[i]!))

// A field never surveyed takes a boundary too.
assert.equal((await post('/api/dashboard/fields/1', { geometry: smaller })).status, 200)
assert.deepEqual(field(1).world.bbox, after.world.bbox)

// A head count is a whole number above none, and said so rather than passed over.
for (const head of [0, -3, 2.5, 'many'])
  assert.equal((await post('/api/dashboard/herds/1', { head_count: head, pressure_profile: 'calm' })).status, 422)
assert.equal((await post('/api/dashboard/herds/1', { head_count: 0 }, true)).location, '/dashboard/fields?farm=1&e=herd')
assert.deepEqual(store.query('SELECT head_count, pressure_profile FROM herds').get(), { head_count: 40, pressure_profile: 'standard' })
assert.equal((await post('/api/dashboard/herds/1', { head_count: '41', pressure_profile: 'shy', has_breeding_male: '1' }, true)).location, '/dashboard/fields?farm=1&ok=herd_updated')
assert.deepEqual(store.query('SELECT head_count, pressure_profile, has_breeding_male FROM herds').get(), { head_count: 41, pressure_profile: 'shy', has_breeding_male: 1 })
store.close()

console.log(JSON.stringify({ oracle: 'field-boundary' }))
