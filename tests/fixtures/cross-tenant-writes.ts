import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/**
 * Two farmers, each with a holding. Farmer A aims every dashboard and herding
 * write at farmer B's rows, both naming B's holding and naming A's own holding
 * with B's row ids. Each must be refused and leave B's holding exactly as it
 * was. The same request on A's own rows must succeed, so a refusal is the
 * tenancy check and not a malformed request.
 */
const origin = 'http://localhost'
const farmers: { id: number, token: string }[] = []
for (const name of ['a', 'b']) {
  const user = await db.insertInto('users').values({ name: `Farmer ${name}`, email: `farmer-${name}@example.test`, password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
  assert(user?.id)
  const session = await Auth.loginUsingId(Number(user.id))
  assert(session)
  farmers.push({ id: Number(user.id), token: String(session.token) })
}

interface Holding { farm: number, field: number, spareField: number, herds: number[], season: number, scheduled: number, flown: number, detection: number, bulkDetection: number, capability: number, drone: number, planned: number, authorised: number, flying: number }

async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await db.insertInto(table).values(values).returningAll().executeTakeFirst() as { id?: number } | undefined
  assert(row?.id, `${table} row created`)
  return Number(row.id)
}

async function holding(owner: number, tag: string): Promise<Holding> {
  const farm = await insert('farms', { user_id: owner, name: `Holding ${tag}`, slug: `holding-${tag}` })
  const field = await insert('fields', { farm_id: farm, name: `Field ${tag}`, slug: `field-${tag}`, crop: 'wheat', hectares: 10, status: 'active' })
  const spareField = await insert('fields', { farm_id: farm, name: `Spare ${tag}`, slug: `spare-${tag}`, crop: 'grass', hectares: 5, status: 'active' })
  const herds = []
  for (const n of [1, 2, 3])
    herds.push(await insert('herds', { farm_id: farm, field_id: field, name: `Herd ${tag}${n}`, slug: `herd-${tag}-${n}`, species: 'sheep', head_count: 40 }))
  const season = await insert('field_seasons', { farm_id: farm, field_id: field, year: 2025, crop: 'wheat', yield_t_ha: 7 })
  const scheduled = await insert('missions', { farm_id: farm, field_id: field, purpose: 'field-mapping', status: 'scheduled' })
  const flown = await insert('missions', { farm_id: farm, field_id: field, purpose: 'targeted-weed-control', status: 'complete', flown_at: '2026-06-01 06:00:00', hectares_covered: 10 })
  const detection = await insert('detections', { farm_id: farm, mission_id: flown, field_id: field, kind: 'weed', label: 'Thistle', severity: 'high', status: 'open' })
  const bulkDetection = await insert('detections', { farm_id: farm, mission_id: flown, field_id: field, kind: 'weed', label: 'Dock', severity: 'low', status: 'open' })
  await insert('detection_photos', { farm_id: farm, detection_id: detection, sha256: 'a'.repeat(64), byte_length: 3, content_base64: 'AAAA' })
  await insert('flight_tracks', { farm_id: farm, mission_id: flown, started_at: '2026-06-01T06:00:00.000Z', duration_seconds: 10, points: '[[0,50,10,0,null,null],[10,50,10.001,0,null,null]]' })
  await insert('flight_frames', { farm_id: farm, mission_id: flown, sequence: 1, offset_seconds: 5, latitude: 50, longitude: 10, sha256: 'b'.repeat(64), byte_length: 3, content_base64: 'AAAA' })
  const capability = await insert('farm_capabilities', { farm_id: farm, feature_slug: 'field-mapping', status: 'active' })
  const drone = await insert('drones', { farm_id: farm, callsign: `OF-${tag}`, model: 'Scout', payload: 'rgb', status: 'docked', device_key_hash: tag.repeat(64) })
  const move = (herd: number, status: string) => insert('herd_moves', { farm_id: farm, herd_id: herd, from_field_id: field, to_field_id: spareField, reason: 'rotation', status })
  return { farm, field, spareField, herds, season, scheduled, flown, detection, bulkDetection, capability, drone, planned: await move(herds[0]!, 'planned'), authorised: await move(herds[1]!, 'authorised'), flying: await move(herds[2]!, 'flying') }
}

const a = await holding(farmers[0]!.id, 'a')
const b = await holding(farmers[1]!.id, 'b')

/** Every row on a holding, in every table a write could touch. */
async function snapshot(h: Holding): Promise<string> {
  const tables: Record<string, unknown[]> = {}
  for (const table of ['farms', 'fields', 'field_seasons', 'herds', 'herd_counts', 'detection_photos', 'flight_tracks', 'flight_frames', 'missions', 'farm_capabilities', 'drones', 'herd_moves'])
    tables[table] = await db.selectFrom(table).selectAll().where(table === 'farms' ? 'id' : 'farm_id', '=', h.farm).orderBy('id').execute()
  tables.detections = await db.selectFrom('detections').selectAll().where('field_id', 'in', [h.field, h.spareField]).orderBy('id').execute()
  return JSON.stringify(tables)
}

async function post(path: string, body: Record<string, unknown>, farmer = 0): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${farmers[farmer]!.token}` },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return response
}

/** An HTML form action answers with a redirect; a refusal carries `e=` or sends the farmer away. */
function refused(response: Response): boolean {
  if (response.status >= 400)
    return true
  const location = response.headers.get('Location') ?? ''
  return response.status >= 300 && response.status < 400 && (/[?&]e=/.test(location) || location.endsWith('/login'))
}

/** `byHolding`: the request reaches B only through the holding it names, so naming A's own is not an attack. */
type Attack = { name: string, byHolding?: true, path: (h: Holding) => string, body: (target: Holding, named: Holding) => Record<string, unknown> }

const attacks: Attack[] = [
  { name: 'switch a capability off', byHolding: true, path: () => '/api/dashboard/capability', body: (_t, n) => ({ farm_id: n.farm, slug: 'field-mapping', intent: 'disable' }) },
  { name: 'enable a capability on a field', path: () => '/api/dashboard/capability', body: (t, n) => ({ farm_id: n.farm, field_id: t.field, slug: 'pest-monitoring', intent: 'enable' }) },
  { name: 'book a flight', path: () => '/api/dashboard/flight', body: (t, n) => ({ farm_id: n.farm, field_id: t.field, purpose: 'pest-monitoring' }) },
  { name: 'record a drone\'s papers', path: t => `/api/dashboard/drone/${t.drone}/papers`, body: (_t, n) => ({ farm_id: n.farm, operator_registration_id: 'DEUtest000000001', insurance_until: '2099-01-01', flight_permit: 'LBA-1', flight_permit_until: '2099-01-01' }) },
  { name: 'disconnect a drone', path: t => `/api/dashboard/drone/${t.drone}/disconnect`, body: (_t, n) => ({ farm_id: n.farm }) },
  { name: 'cancel a flight', path: () => '/api/dashboard/flight-cancel', body: (t, n) => ({ farm_id: n.farm, flight_id: t.scheduled }) },
  { name: 'resolve a detection', path: () => '/api/dashboard/detection', body: (t, n) => ({ farm_id: n.farm, detection_id: t.detection, intent: 'treated' }) },
  { name: 'resolve detections in bulk', path: () => '/api/dashboard/detections/bulk', body: (t, n) => ({ farm_id: n.farm, detection_ids: `${t.bulkDetection}`, intent: 'dismiss' }) },
  { name: 'add a field', byHolding: true, path: () => '/api/dashboard/fields', body: (_t, n) => ({ farm_id: n.farm, name: 'Planted field', crop: 'maize', hectares: 3 }) },
  { name: 'edit a field', path: t => `/api/dashboard/fields/${t.field}`, body: (_t, n) => ({ farm_id: n.farm, name: 'Renamed field', crop: 'oats' }) },
  { name: 'add a season', path: () => '/api/dashboard/seasons', body: (t, n) => ({ farm_id: n.farm, field_id: t.field, year: 2024, crop: 'barley', yield_t_ha: 6 }) },
  { name: 'edit a season', path: t => `/api/dashboard/seasons/${t.season}`, body: (_t, n) => ({ farm_id: n.farm, year: 2025, crop: 'rye' }) },
  { name: 'delete a season', path: t => `/api/dashboard/seasons/${t.season}/delete`, body: (_t, n) => ({ farm_id: n.farm }) },
  { name: 'add a herd', path: () => '/api/dashboard/herds', body: (t, n) => ({ farm_id: n.farm, field_id: t.field, name: 'Planted herd', species: 'cattle', head_count: 12 }) },
  { name: 'edit a herd', path: t => `/api/dashboard/herds/${t.herds[0]}`, body: (_t, n) => ({ farm_id: n.farm, name: 'Renamed herd', pressure_profile: 'calm' }) },
  { name: 'count a herd', path: t => `/api/dashboard/herds/${t.herds[0]}/count`, body: (_t, n) => ({ farm_id: n.farm, head: 39 }) },
  { name: 'add a finding', path: () => '/api/dashboard/detections', body: (t, n) => ({ farm_id: n.farm, field_id: t.field, kind: 'weed', severity: 'low', label: 'Planted finding' }) },
  { name: 'remove a photo', path: t => `/api/dashboard/detections/${t.detection}/photo/remove`, body: (_t, n) => ({ farm_id: n.farm }) },
  { name: 'authorise a move', path: t => `/api/herding/${t.planned}/authorise`, body: (_t, n) => ({ farm_id: n.farm }) },
  { name: 'reject a move', path: t => `/api/herding/${t.planned}/reject`, body: (_t, n) => ({ farm_id: n.farm, reason: 'not today' }) },
  { name: 'stop a move', path: t => `/api/herding/${t.authorised}/abort`, body: (_t, n) => ({ farm_id: n.farm, reason: 'stopped_manually' }) },
  { name: 'start a move', path: t => `/api/herding/${t.authorised}/start`, body: (_t, n) => ({ farm_id: n.farm }) },
  { name: 'complete a move', path: t => `/api/herding/${t.flying}/complete`, body: (t, n) => ({ farm_id: n.farm, confirmed_field_id: t.spareField, battery_end_pct: 60 }) },
]

let refusals = 0
const before = await snapshot(b)
for (const attack of attacks) {
  // Naming B's holding outright, then naming A's own holding with B's row ids.
  for (const named of attack.byHolding ? [b] : [b, a]) {
    const response = await post(attack.path(b), attack.body(b, named))
    assert(refused(response), `${attack.name} on B's holding (naming ${named === b ? 'B' : 'A'}): answered ${response.status} ${response.headers.get('Location') ?? ''}`)
    assert.equal(await snapshot(b), before, `${attack.name}: B's holding is unchanged`)
    refusals++
  }
}

// The same requests on A's own rows go through, so each refusal above came
// from the tenancy check. Start and complete need a flight plan that this
// fixture does not build; their own success path is covered where moves are
// planned and flown.
const ownControls = new Set(['switch a capability off', 'enable a capability on a field', 'book a flight', 'record a drone\'s papers', 'disconnect a drone', 'cancel a flight', 'resolve a detection', 'resolve detections in bulk', 'add a field', 'edit a field', 'add a season', 'edit a season', 'delete a season', 'add a herd', 'edit a herd', 'count a herd', 'add a finding', 'remove a photo', 'reject a move', 'stop a move'])
let accepted = 0
for (const attack of attacks.filter(attack => ownControls.has(attack.name))) {
  const ownBefore = await snapshot(a)
  const response = await post(attack.path(a), attack.body(a, a))
  assert(!refused(response), `${attack.name} on A's own holding: answered ${response.status} ${response.headers.get('Location') ?? ''}`)
  assert.notEqual(await snapshot(a), ownBefore, `${attack.name}: A's own holding changed`)
  accepted++
}
assert.equal(await snapshot(b), before, 'B\'s holding is unchanged after A worked on its own')

// One entry per field, year and crop, however the crop is written.
const seasonBody = { farm_id: a.farm, field_id: a.field, year: 2023, crop: 'Oats' }
assert.equal((await post('/api/dashboard/seasons', seasonBody)).status, 200)
assert.equal((await post('/api/dashboard/seasons', { ...seasonBody, crop: 'oats' })).status, 409, 'the same crop twice in a year is refused')
assert.equal((await post('/api/dashboard/seasons', { ...seasonBody, crop: 'Mustard' })).status, 200, 'a catch crop in the same year is not')
assert.equal((await post('/api/dashboard/seasons', { ...seasonBody, year: 2022, seed_eur_ha: -1 })).status, 422)

// A holding's segment is one the catalog lists. One recorded under an older value keeps it when
// the profile is saved unchanged, and anything else is refused.
const segmentOf = async () => String((await db.selectFrom('farms').select(['segment']).where('id', '=', a.farm).executeTakeFirst())?.segment ?? '')
await db.updateTable('farms').set({ segment: 'mixed' }).where('id', '=', a.farm).execute()
assert.equal((await post('/api/account/farm', { farm_id: a.farm, name: 'Holding a', segment: 'mixed' })).status, 200, 'the recorded segment can be saved unchanged')
assert.equal(await segmentOf(), 'mixed')
assert.equal((await post('/api/account/farm', { farm_id: a.farm, name: 'Holding a', segment: 'vineyards and more' })).status, 422, 'a segment the catalog does not list is refused')
assert.equal(await segmentOf(), 'mixed')
assert.equal((await post('/api/account/farm', { farm_id: a.farm, name: 'Holding a', segment: 'livestock' })).status, 200)
assert.equal(await segmentOf(), 'livestock', 'a listed segment is saved')

console.log(JSON.stringify({ oracle: 'cross-tenant-writes', attacks: attacks.length, refusals, ownControls: accepted }))
await log.flush()
