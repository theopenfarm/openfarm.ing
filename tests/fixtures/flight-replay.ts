import type { ReplayPoint } from '../../resources/functions/flight-replay'
import assert from 'node:assert/strict'
import { assignRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { DEMO_LIVESTOCK_FARM } from '../../app/Support/content/demo-livestock'
import { addLivestockHolding, addSampleRecordings, demonstrationHoldings } from '../../app/Support/demo-holdings'
import { deviceKeyHash } from '../../app/Support/drone/link'
import { FRAME_RETENTION_DAYS, purgeFlightFrames } from '../../app/Support/flight-recordings'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { read, submit, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()
mail.fake()

async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await db.insertInto(table as 'farms').values(values as never).returning(['id']).executeTakeFirst()
  return Number(row!.id)
}
const at = (east: number, north: number) => [10 + east / 71_500, 50 + north / 111_195]
const outline = (east: number) => JSON.stringify({ ring: [at(east, 0), at(east + 300, 0), at(east + 300, 200), at(east, 200)], holes: [], bbox: [...at(east, 0), ...at(east + 300, 200)] })

const owner = await visitor('replay-owner@example.test')
const neighbour = await visitor('replay-neighbour@example.test')
const farm = await insert('farms', { user_id: owner.id, name: 'Hof Eins', slug: 'hof-eins', hectares: 12 })
const other = await insert('farms', { user_id: neighbour.id, name: 'Hof Zwei', slug: 'hof-zwei', hectares: 12 })
const [north, south] = [
  await insert('fields', { farm_id: farm, name: 'Nord', slug: 'nord', crop: 'wheat', hectares: 6, status: 'active', world_geometry: outline(0) }),
  await insert('fields', { farm_id: farm, name: 'Süd', slug: 'sued', crop: 'wheat', hectares: 6, status: 'active', world_geometry: outline(400) }),
]
const [key, otherKey] = ['own-drone-key-'.padEnd(48, 'a'), 'other-drone-key-'.padEnd(48, 'b')]
const hashOf = (secret: string) => deviceKeyHash(new Headers({ authorization: `Bearer ${secret}` }))!
const drone = await insert('drones', { farm_id: farm, callsign: 'OF-A', model: 'Scout', payload: 'multispectral', status: 'docked', device_key_hash: hashOf(key) })
await insert('drones', { farm_id: other, callsign: 'OF-B', model: 'Scout', payload: 'multispectral', status: 'docked', device_key_hash: hashOf(otherKey) })
const mission = (values: Record<string, unknown>) => insert('missions', { farm_id: farm, field_id: north, purpose: 'plant-disease-detection', status: 'complete', flown_at: '2026-06-01T06:00:00.000Z', duration_minutes: 10, ...values })
const flown = await mission({ drone_id: drone })
const silent = await mission({ field_id: south, drone_id: drone })
const planned = await mission({ status: 'scheduled', flown_at: null, drone_id: drone })
const finding = await insert('detections', { farm_id: farm, mission_id: flown, field_id: north, kind: 'disease', label: 'Yellow rust', severity: 'high', status: 'open', x: 0.5, y: 0.5 })

async function send(path: string, secret: string | null, body: unknown): Promise<{ status: number, json: any }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...(secret ? { Authorization: `Bearer ${secret}` } : {}) },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return { status: response.status, json: await response.json().catch(() => null) }
}
/** A JPEG with a note in it that says where it was taken, and a little picture. */
function jpeg(shade: number): string {
  const note = Buffer.from('Exif\0\0GPS 50.0000 10.0000')
  const length = Buffer.alloc(2)
  length.writeUInt16BE(note.length + 2)
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE1]), length, note,
    Buffer.from([0xFF, 0xDB, 0x00, 0x43, 0x00]), Buffer.alloc(64, 1),
    Buffer.from([0xFF, 0xDA, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3F, 0x00]), Buffer.alloc(40, shade), Buffer.from([0xFF, 0xD9]),
  ]).toString('base64')
}
const points = Array.from({ length: 61 }, (_, i) => [i * 10, at(i * 5, 100)[1], at(i * 5, 100)[0], 60, 90, 95 - i / 2])
const track = { started_at: '2026-06-01T06:00:00.000Z', points }
const frame = (sequence: number, seconds: number) => ({ sequence, offset_seconds: seconds, latitude: 50.0009, longitude: 10.001, altitude_m: 60, heading_deg: 90, jpeg_base64: jpeg(sequence) })

// 1. The drone sends what it recorded, as often as its connection makes it.
const trackPath = `/api/drones/flights/${flown}/track`
const framePath = `/api/drones/flights/${flown}/frames`
assert.equal((await send(trackPath, null, track)).status, 401)
assert.equal((await send(trackPath, otherKey, track)).status, 404, 'another holding\'s drone')
assert.equal((await send(`/api/drones/flights/${planned}/track`, key, track)).status, 404, 'a flight that has not left')
for (const wrong of [{ ...track, points: [points[0]] }, { ...track, points: [points[1], points[0]] }, { ...track, points: [[0, 95, 10, 60], [1, 50, 10, 60]] }, { ...track, started_at: '2999-01-01T00:00:00.000Z' }])
  assert.equal((await send(trackPath, key, wrong)).status, 422)
assert.deepEqual((await send(trackPath, key, { ...track, points: points.slice(0, 20) })).json.data, { missionId: flown, stored: true, points: 20 })
assert.deepEqual((await send(trackPath, key, track)).json.data, { missionId: flown, stored: true, points: 61 }, 'the whole track replaces half of it')
assert.equal((await send(trackPath, key, { ...track, points: points.slice(0, 20) })).json.data.stored, false, 'and is not cut short again')
assert.equal((await send(framePath, key, frame(1, 50))).status, 201)
assert.equal((await send(framePath, key, frame(1, 50))).json.data.status, 'repeated')
assert.equal((await send(framePath, key, { ...frame(1, 50), jpeg_base64: jpeg(9) })).status, 409)
assert.equal((await send(framePath, key, { ...frame(2, 200), jpeg_base64: Buffer.from('<svg onload=alert(1)>').toString('base64') })).status, 422)
assert.equal((await send(framePath, key, frame(2, 200))).status, 201)
assert.equal((await send(framePath, otherKey, frame(3, 300))).status, 404)

// 2. The people of the holding play it back, each as far as their role goes.
const watch = async (id: number, token?: string, path = 'flights') => {
  const response = await read(`/api/${path}/${id}/replay?farm=${farm}`, token)
  return { status: response.status, data: (await response.json().catch(() => null) as { data?: any } | null)?.data }
}
assert.equal((await watch(flown)).status, 401)
assert.notEqual((await watch(flown, neighbour.token)).status, 200)
const replay = (await watch(flown, owner.token)).data
assert.deepEqual([replay.basis, replay.title, replay.data.durationSeconds, replay.data.frames.length, replay.data.sampleImage], ['recorded', 'Nord', 600, 2, null])
assert.deepEqual(replay.marks.map((mark: any) => [mark.id, mark.label]), [[finding, 'Yellow rust']])
assert.equal(replay.marks[0].t, 300, 'the finding comes up when the drone is over it')
assert((replay.data.points as ReplayPoint[]).every(([, x, y]) => x >= 0 && x <= replay.data.width && y >= 0 && y <= replay.data.height), 'the map holds the whole track')

const person = async (role: 'co_manager' | 'agronomist', fieldIds: number[] | null, name: string) => {
  const member = await visitor(`${name}@example.test`)
  assert(grantFarmTeamAccess({ farmId: farm, email: member.email, displayName: name, role, fieldIds, invitedByUserId: owner.id }).ok)
  return member
}
const southOnly = await person('co_manager', [south], 'south-only')
const agronomist = await person('agronomist', null, 'agronomist')
assert.equal((await watch(flown, agronomist.token)).status, 403, 'a role that reads no flights')
assert(!(await renderPage('dashboard/detections', { token: agronomist.token, query: `farm=${farm}` })).includes('/dashboard/replay'), 'and is offered no replay')
assert.equal((await watch(flown, southOnly.token)).status, 404, 'a flight over a field outside the grant')
assert.equal((await watch(silent, southOnly.token)).status, 200)
const picture = `/api/flights/${flown}/frames/1?farm=${farm}`
assert.equal((await read(picture)).status, 401)
assert.notEqual((await read(picture, neighbour.token)).status, 200)
assert.equal((await read(picture, southOnly.token)).status, 404)
const shown = await read(picture, owner.token)
assert.equal(shown.headers.get('content-type'), 'image/jpeg')
assert(!Buffer.from(await shown.arrayBuffer()).includes('GPS'), 'the camera\'s own notes are gone')

// A flight without a recording says so, and never has pictures.
const route = (await watch(silent, owner.token)).data
assert.deepEqual([route.basis, route.data.frames.length, route.data.sampleImage, route.data.durationSeconds], ['planned', 0, null, 600])
assert.equal((await watch(planned, owner.token)).status, 404)
const silentPage = await renderPage('dashboard/replay', { token: owner.token, query: `flight=${silent}&farm=${farm}` })
assert(silentPage.includes('sent no recording') && silentPage.includes('{t:replay.cameraNone}'))

// 3. The pages: a button where there is something to play, and a player that is whole.
await db.unsafe('INSERT OR IGNORE INTO roles(name, guard_name) VALUES (\'admin\', \'web\')')
const staff = await visitor('replay-staff@example.test')
await assignRole({ id: staff.id }, 'admin')
for (const token of [owner.token, staff.token]) {
  const html = await renderPage('dashboard/replay', { token, query: `flight=${flown}&finding=${finding}&farm=${farm}` })
  assert.deepEqual(unbalancedTags(html), [])
  assert(html.includes('Yellow rust') && html.includes(`/api/flights/${flown}/frames/2?farm=${farm}`) && html.includes('data-replay-start="300"'))
  assert.equal(html.includes('{t:replay.removeButton}'), token === owner.token, 'only who may change flights is offered to delete pictures')
  for (const page of ['dashboard', 'dashboard/flights', 'dashboard/detections', 'dashboard/fields']) {
    const listed = await renderPage(page, { token, query: `farm=${farm}` })
    assert.deepEqual(unbalancedTags(listed), [], page)
    assert(listed.includes(`/dashboard/replay?flight=${flown}`), `${page} leads to the replay`)
    assert(!listed.includes(`/dashboard/replay?flight=${planned}`), `${page}: nothing to play before a flight`)
  }
}
assert(!(await renderPage('dashboard/replay', { token: southOnly.token, query: `flight=${flown}&farm=${farm}` })).includes('Yellow rust'))
assert(!(await renderPage('dashboard/replay', { token: neighbour.token, query: `flight=${flown}&farm=${farm}` })).includes('Yellow rust'))

// 4. The demonstration holdings: filled once, and nobody's own farm is touched.
const before = await db.unsafe('SELECT mission_id FROM flight_tracks ORDER BY id')
assert.equal(await addLivestockHolding(), true)
assert.equal(await addLivestockHolding(), false)
const erased = await insert('farms', { name: 'x', slug: 'erased-1', deleted_at: '2026-01-01T00:00:00.000Z' })
const demo = Number((await db.selectFrom('farms').select(['id']).where('slug', '=', DEMO_LIVESTOCK_FARM.slug).executeTakeFirst())!.id)
assert.deepEqual(await demonstrationHoldings(), [demo], `neither the owned holdings nor ${erased}`)
const drawn = await insert('fields', { farm_id: demo, name: 'Drawn', slug: 'drawn', crop: 'wheat', hectares: 88, status: 'active', latitude: 49.8, longitude: 9.6, boundary: '[[0.9,0.5],[0.5,0.9],[0.1,0.5],[0.5,0.1]]' })
await insert('missions', { farm_id: demo, field_id: drawn, purpose: 'weed-mapping', status: 'complete', flown_at: '2026-06-01T06:00:00.000Z', duration_minutes: 22 })
assert.equal(await addSampleRecordings(), 11, 'five patrols, five drives and the flight over the drawn field')
assert.equal(await addSampleRecordings(), 0)
assert.equal((await db.unsafe('SELECT id FROM flight_tracks WHERE farm_id = ?', [farm])).length, before.length, 'no sample on a real holding')

const moves = await db.unsafe<{ id: number, mission_id: number, status: string, closest_approach_m: number }>('SELECT id, mission_id, status, closest_approach_m FROM herd_moves WHERE farm_id = ? ORDER BY id', [demo])
assert.equal(moves.length, 5)
for (const move of moves) {
  const drive = await read(`/api/herding/moves/${move.id}/replay?farm=${demo}`, staff.token)
  const { data } = await drive.json() as { data: any }
  assert.deepEqual([data.kind, data.basis, data.data.sampleImage, data.outlines.length], ['drive', 'sample', 'pasture', 2])
  assert(data.data.mob.length > 50 && data.data.points.length > 100 && data.corridor)
}
for (const flight of await db.unsafe<{ mission_id: number }>('SELECT mission_id FROM flight_tracks WHERE farm_id = ?', [demo])) {
  const { data } = await (await read(`/api/flights/${flight.mission_id}/replay?farm=${demo}`, staff.token)).json() as { data: any }
  assert.equal(data.basis, 'sample')
  const speeds = (await db.selectFrom('flight_tracks').select(['points']).where('mission_id', '=', flight.mission_id).executeTakeFirst())!
  const flownPoints = JSON.parse(String(speeds.points)) as number[][]
  for (let i = 1; i < flownPoints.length; i++) {
    const metres = Math.hypot((flownPoints[i]![1]! - flownPoints[i - 1]![1]!) * 111_195, (flownPoints[i]![2]! - flownPoints[i - 1]![2]!) * 73_000)
    assert(metres / (flownPoints[i]![0]! - flownPoints[i - 1]![0]!) < 16, 'no drone is faster than that')
  }
}
const herding = await renderPage('dashboard/herding', { token: staff.token, query: `farm=${demo}` })
assert.deepEqual(unbalancedTags(herding), [])
assert(moves.every(move => herding.includes(`/dashboard/replay?move=${move.id}`)) && herding.includes('Jungrinder'))
const security = await renderPage('dashboard/security', { token: staff.token, query: `farm=${demo}` })
assert.match(security, /\/dashboard\/replay\?flight=\d+&(?:amp;)?at=210/, 'the alarm leads to the moment the drone was out')
const drivePage = await renderPage('dashboard/replay', { token: staff.token, query: `move=${moves[0]!.id}&farm=${demo}` })
assert.deepEqual(unbalancedTags(drivePage), [])
assert(JSON.parse(drivePage.match(/data-replay="([^"]+)"/)![1]!.replaceAll('&quot;', '"').replaceAll('&#34;', '"').replaceAll('&amp;', '&')).points.length > 100, 'the player gets its data')
assert(drivePage.includes('{t:replay.cameraSample}') && drivePage.includes('data-replay-mob'))

// The first drone to report a drive that named none is entered as the one that flew it.
const drive = await mission({ purpose: 'automated-herding', drone_id: null })
assert.equal((await send(`/api/drones/flights/${drive}/track`, otherKey, track)).status, 404)
assert.equal((await send(`/api/drones/flights/${drive}/track`, key, { ...track, mob_points: [[0, 50, 10], [600, 50.001, 10.001]] })).status, 200)
assert.equal(Number((await db.selectFrom('missions').select(['drone_id']).where('id', '=', drive).executeTakeFirst())!.drone_id), drone)

// 5. Pictures go when somebody asks for it, and by themselves after their time.
const remove = `/api/flights/${flown}/frames/remove`
assert.notEqual((await submit(remove, { farm_id: farm }, { token: neighbour.token, json: true })).status, 200)
assert.equal((await submit(remove, { farm_id: farm }, { token: staff.token, json: true })).status, 403, 'staff only look')
assert.deepEqual(await (await submit(remove, { farm_id: farm }, { token: owner.token, json: true })).json(), { ok: true, removed: 2 })
assert.equal((await watch(flown, owner.token)).data.basis, 'recorded', 'the flight keeps its track')
assert.equal((await send(framePath, key, frame(1, 50))).status, 201)
assert.equal(await purgeFlightFrames(Date.now() + (FRAME_RETENTION_DAYS - 1) * 86_400_000), 0)
assert.equal(await purgeFlightFrames(Date.now() + (FRAME_RETENTION_DAYS + 1) * 86_400_000), 1)

console.log(JSON.stringify({ oracle: 'flight-replay' }))
