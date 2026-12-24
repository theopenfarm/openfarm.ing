import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import type { LonLat } from '../../app/Support/geospatial/parcel-import'
import { gatesByField } from '../../app/Support/geospatial/field-gates'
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
// The road runs out of the smaller outline below, and the shed lies wholly outside it.
const road: LonLat[] = [[10.0025, 52.6005], [10.0036, 52.6005], [10.0036, 52.6008], [10.0025, 52.6008]]
const shed: LonLat[] = [[10.0036, 52.6025], [10.0038, 52.6025], [10.0038, 52.6028]]
const farGate: LonLat = [10.0039, 52.6029]
const place = (point: LonLat) => toFieldSpace(point, before.world.bbox)
const drawn = await post(`/api/dashboard/fields/${north}`, {
  gates: [gate, farGate].map((point, i) => ({ to_field_id: 1, x: place(point)[0], y: place(point)[1], label: i ? 'Far' : 'Lane' })),
  exclusions: [...before.exclusions, { ring: barn.map(place), label: 'Barn' }, { ring: road.map(place), label: 'Road' }, { ring: shed.map(place), label: 'Shed' }],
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
assert.deepEqual(after.exclusions.map((e: any) => e.label), ['Barn', 'Road'], 'the old pond went with the old outline')
const keptRoad = after.exclusions[1].ring as LonLat[]
assert(keptRoad.every(point => point.every(value => value >= 0 && value <= 1)))
assert(Math.max(...keptRoad.map(point => ground(point)[0])) >= 10.003, 'the road is still kept clear up to the edge of the field')
near(ground(keptRoad[0]!), road[0]!)
assert.equal(replaced.body.dropped, 2, 'the gate and the shed outside the new outline are said to be gone')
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

// A holding set up in the browser alone can plan a drive: a herd with a field, and gates between the fields.
const south = Number((await post('/api/dashboard/fields/import-geo', { name: 'South', crop: 'Grass', geometry: box(9.999, 52.596, 10.003, 52.599) })).body.data[0].id)
const lamb = Number((await post('/api/dashboard/herds', { name: 'Lambs', species: 'sheep', head_count: 12 })).body.data.id)
store.exec(`UPDATE herds SET status = 'housed' WHERE id = 1; INSERT INTO farm_capabilities(farm_id, feature_slug, status) VALUES (1, 'automated-herding', 'active')`)
const planned = (body = {}) => post('/api/herding/plan', { herd_id: lamb, to_field_id: south, temperature_c: 14, humidity_percent: 60, wind_speed_ms: 3, wind_gust_ms: 5, ...body }, true)
assert.equal((await planned()).location, '/dashboard/herding?e=no_field&farm=1')

for (const wrong of [{ species: 'geese' }, { head_count: 0.4 }, { head_count: 100_001 }, { status: 'moving' }, { pressure_profile: 'wild' }])
  assert.equal((await post('/api/dashboard/herds', { name: 'Geese', head_count: 5, ...wrong })).status, 422, JSON.stringify(wrong))
assert.equal((await post(`/api/dashboard/herds/${lamb}`, { field_id: 999 })).status, 404)
assert.equal((await post(`/api/dashboard/herds/${lamb}`, { field_id: north, name: 'Autumn lambs' })).status, 200)
assert.deepEqual(store.query('SELECT name, field_id, status FROM herds WHERE id = ?').get(lamb), { name: 'Autumn lambs', field_id: north, status: 'grazing' })
assert.equal((await planned()).location, '/dashboard/herding?e=no_gate&farm=1')

const addGate = (body: Record<string, unknown>) => post(`/api/dashboard/fields/${south}/gates`, { to_field_id: north, position: '52.59900, 10.00100', width_m: 4, label: 'Lane', ...body })
for (const [wrong, code] of [[{ position: 'by the oak' }, 'gate_position'], [{ position: '52.59800, 10.00100' }, 'gate_far'], [{ to_field_id: south }, 'gate_other'], [{ width_m: -1 }, 'gate_width']] as const)
  assert.deepEqual([(await addGate(wrong)).status, (await addGate(wrong)).body.code], [422, code])
const lane = await addGate({})
assert.equal(lane.status, 201, JSON.stringify(lane.body))
near(fromFieldSpace([lane.body.data.x, lane.body.data.y], field(south).world.bbox), [10.001, 52.599])
// Listed under both fields, wherever it was entered.
const listed = gatesByField(store.query('SELECT id, name, gates, world_geometry FROM fields').all() as any[])
for (const id of [north, south])
  assert(listed.get(id)!.some(item => item.key === lane.body.data.key && item.position === '52.59900, 10.00100' && item.fieldId === south))

const drive = await planned()
assert.equal(drive.location, '/dashboard/herding?ok=planned&farm=1')
// While that drive waits, what it was planned on stays as it is; the name does not matter to it.
assert.equal((await post(`/api/dashboard/herds/${lamb}`, { field_id: south }, true)).location, '/dashboard/fields?farm=1&e=herd_planned')
assert.equal((await post(`/api/dashboard/herds/${lamb}`, { name: 'Lambs', field_id: north, status: 'grazing', head_count: 12 })).status, 200)

assert.equal((await post(`/api/dashboard/fields/${south}/gates`, { remove: lane.body.data.key })).status, 200)
assert.equal((await post(`/api/dashboard/fields/${south}/gates`, { remove: lane.body.data.key })).status, 404)
store.close()

console.log(JSON.stringify({ oracle: 'field-boundary' }))
