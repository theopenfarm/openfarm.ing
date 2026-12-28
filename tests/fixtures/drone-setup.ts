import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { planCapabilityFlights } from '../../app/Jobs/ScheduleCapabilityFlights'
import { watchDrones } from '../../app/Jobs/WatchDrones'
import { composeSecurityAlertEmail } from '../../app/Mail/SecurityAlertEmail'
import { sunElevationDeg } from '../../app/Support/agronomy/sunset'
import { mustReturn, nextOrder, openFlights } from '../../app/Support/drone/dispatch'
import { waitingDeliveries } from '../../app/Support/notifications/outbox'
import { read, submit, visitor } from '../support/console-visitor'
import { daylitPlace } from '../support/daylight'
import { renderPage, visibleText } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()
mail.fake()

const HOUR = 3_600_000
const inDays = (days: number) => new Date(Date.now() + days * 24 * HOUR).toISOString().slice(0, 10)

/** Today's weather, dry unless a test says otherwise. Nothing but the forecast is fetched. */
let sky: 'dry' | 'rain' | 'down' = 'dry'
globalThis.fetch = (async (input: unknown) => {
  assert.match(String(input), /open-meteo/)
  if (sky === 'down')
    return new Response('', { status: 503 })
  return Response.json({
    utc_offset_seconds: 0,
    current: { time: new Date(Date.now() - 60_000).toISOString().slice(0, 16), interval: 900, temperature_2m: 18, relative_humidity_2m: 55, wind_speed_10m: 2, wind_gusts_10m: 3, precipitation: sky === 'rain' ? 0.4 : 0, cloud_cover: 20, visibility: 20_000, dew_point_2m: 8 },
    current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', relative_humidity_2m: '%', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', precipitation: 'mm', cloud_cover: '%', visibility: 'm', dew_point_2m: '°C' },
  })
}) as unknown as typeof fetch

const owner = await visitor('drone-owner@example.test')
const neighbour = await visitor('drone-neighbour@example.test')

/** A holding by the dock, with one field drawn on the map unless told otherwise. */
const place = daylitPlace()
const at = (east: number, north: number) => [place.longitude + east / 109_600, place.latitude + north / 110_600]
let holdings = 0
async function farmOf(userId: number, outlined = true): Promise<{ id: number, fieldId: number }> {
  const name = `Hof ${++holdings}`
  const farm = await db.insertInto('farms').values({ user_id: userId, name, slug: `hof-${holdings}`, hectares: 40 }).returning(['id']).executeTakeFirst()
  const outline = { ring: [at(100, 100), at(400, 100), at(400, 300), at(100, 300), at(100, 100)], holes: [] }
  const field = await db.insertInto('fields').values({ farm_id: Number(farm!.id), name: `Acker ${holdings}`, slug: `acker-${holdings}`, crop: 'Wheat', hectares: 6, status: 'active', ...(outlined ? { world_geometry: JSON.stringify(outline) } : {}) } as any).returning(['id']).executeTakeFirst()
  return { id: Number(farm!.id), fieldId: Number(field!.id) }
}

const papers = { operator_registration_id: 'DEUtest000000001', insurance_until: inDays(200), flight_permit: 'LBA-TEST-1', flight_permit_until: inDays(200) }
const machine = (serial: string, extra: Record<string, unknown> = {}) => ({
  serial, model: 'Scout 2', payload: 'multispectral', state: 'docked', battery_percent: 96,
  latitude: place.latitude, longitude: place.longitude, flight_hours: 12, hours_since_inspection: 4, battery_cycles: 30, papers, ...extra,
})
const keyOf = (name: string) => `${name}-own-secret-`.padEnd(48, 'x')

async function drone(path: string, key: string | null, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number, json: any }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return { status: response.status, json: await response.json().catch(() => null) }
}
const checkIn = (key: string | null, body: unknown) => drone('/api/drones/check-in', key, body)
const ended = (response: Response) => new URL(response.headers.get('location') ?? '', 'http://localhost').search
const page = async (farmId: number, token = owner.token, query = '') => visibleText(await renderPage('dashboard/drone', { token, query: `farm=${farmId}${query}` }))

// 1. The farmer types the code, the drone is switched on later, and that is the whole setup.
const home = await farmOf(owner.id)
assert.match(await page(home.id), /connectTitle/)
assert.equal(ended(await submit('/api/dashboard/drone/connect', { farm_id: home.id, setup_code: 'nonsense!' }, { token: owner.token })), `?farm=${home.id}&e=code`)
assert.equal(ended(await submit('/api/dashboard/drone/connect', { farm_id: home.id, setup_code: 'k7m2 9qxd' }, { token: owner.token })), `?farm=${home.id}&ok=waiting`)
assert.match(await page(home.id), /K7M2-9QXD/)
assert.equal((await submit('/api/dashboard/drone/connect', { farm_id: home.id, setup_code: 'K7M29QXD' }, { token: neighbour.token, json: true })).status, 403, 'not on somebody else\'s holding')

const scout = keyOf('scout')
assert.equal((await checkIn(null, machine('SN-1', { setup_code: 'K7M29QXD' }))).status, 401)
assert.equal((await checkIn('short', machine('SN-1', { setup_code: 'K7M29QXD' }))).status, 401)
assert.equal((await checkIn(scout, machine('SN-1'))).status, 422, 'an unknown drone needs its code')
assert.equal((await checkIn(scout, machine('SN-1', { setup_code: 'K7M29QXD', battery_percent: 400 }))).status, 422)

const hello = await checkIn(scout, machine('SN-1', { setup_code: 'K7M29QXD' }))
assert.equal(hello.status, 200, JSON.stringify(hello.json))
assert.equal(hello.json.status, 'connected')
assert.equal(hello.json.hold, null, 'it leaves for its first flight on the very first check-in')
const flight = hello.json.flight
assert.equal(flight.field.name, 'Acker 1')
assert(flight.route.lines.length > 3 && flight.route.distanceM > 0)
const droneId = hello.json.drone.id as number

const active = await db.selectFrom('farm_capabilities').select(['feature_slug']).where('farm_id', '=', home.id).where('status', '=', 'active').execute()
assert(active.length >= 2, 'what its camera can do is switched on')
const own = await db.selectFrom('drones').selectAll().where('id', '=', droneId).executeTakeFirst()
assert.equal(Number(own!.farm_id), home.id)
assert(!JSON.stringify(own).includes(scout), 'its key is kept as a hash only')

// 2. A lost answer costs nothing, and one flight is out at a time.
const again = await checkIn(scout, machine('SN-1', { setup_code: 'K7M29QXD' }))
assert.equal(again.json.flight.missionId, flight.missionId)
assert.equal((await db.selectFrom('drones').select(['id']).where('farm_id', '=', home.id).execute()).length, 1)
const airborne = await checkIn(scout, machine('SN-1', { state: 'in_flight', mission_id: flight.missionId, battery_percent: 70 }))
assert.deepEqual([airborne.json.returnHome, airborne.json.flight], [false, null])
assert.equal(ended(await submit(`/api/dashboard/drone/${droneId}/disconnect`, { farm_id: home.id }, { token: owner.token })), `?farm=${home.id}&e=in_flight`)
assert.match(await page(home.id), /state\.flying/)

// 3. It files its own results and logbook; nobody else's drone can.
const telemetry = { max_cell_voltage_sag_v: 0.1, max_motor_temp_delta_c: 4, rms_vibration_ms2: 3, rtk_fix_loss_percent: 0.2, min_battery_reserve_percent: 42 }
const landed = { outcome: 'complete', flown_at: new Date().toISOString(), duration_minutes: 14, hectares_covered: 6, findings: [], telemetry }
const results = `/api/drones/flights/${flight.missionId}/results`
assert.equal((await drone(results, keyOf('stranger'), landed)).status, 401)
assert.equal((await drone(results, scout, { ...landed, telemetry: undefined })).status, 422, 'a flight that took place is logged')
const filed = await drone(results, scout, landed)
assert.equal(filed.status, 200, JSON.stringify(filed.json))
assert.equal((await db.selectFrom('missions').select(['status']).where('id', '=', flight.missionId).executeTakeFirst())!.status, 'complete')
assert.notEqual((await drone(results, scout, landed)).status, 500, 'sending it twice does no harm')

// 4. With nobody touching anything it takes the next one, and stops when all are done.
let flown = 1
for (;;) {
  const next = await checkIn(scout, machine('SN-1'))
  if (!next.json.flight) {
    assert.equal(next.json.hold, 'nothing_due')
    break
  }
  assert.equal((await drone(`/api/drones/flights/${next.json.flight.missionId}/results`, scout, landed)).status, 200)
  assert(++flown < 10)
}
assert(flown >= 2)
assert.match(await page(home.id), /hold\.nothing_due/)

// 5. What holds it is said, and never guessed away.
const held = async (key: string, body: unknown) => (await checkIn(key, body)).json.hold
const yard = await farmOf(owner.id)
const second = keyOf('second')
const bare = { ...machine('SN-2'), papers: undefined, setup_code: 'ABCD2345' }
const early = await checkIn(second, bare)
assert.equal(early.json.status, 'waiting', 'the other way round: the drone is on before its code is typed')
// Somebody who read the code off the box announces it too. Neither is guessed: the farmer compares serial numbers.
await checkIn(keyOf('impostor'), { ...bare, serial: 'SN-FAKE' })
const connect = (extra: Record<string, string> = {}) => submit('/api/dashboard/drone/connect', { farm_id: yard.id, setup_code: 'ABCD-2345', ...extra }, { token: owner.token })
assert.equal(ended(await connect()), `?farm=${yard.id}&ok=choose`)
const choices = await page(yard.id)
assert(choices.includes('SN-2') && choices.includes('SN-FAKE'), 'both are shown by serial number')
assert.equal((await db.selectFrom('drones').select(['id']).where('farm_id', '=', yard.id).execute()).length, 0, 'and none is connected')
assert.equal(ended(await connect({ pick: createHash('sha256').update(second).digest('hex').slice(0, 12) })), `?farm=${yard.id}&ok=connected`)
assert.notEqual((await checkIn(keyOf('impostor'), { ...bare, serial: 'SN-FAKE' })).json.status, 'connected')
assert.match(await page(yard.id), /SN-2/, 'the connected drone says its serial number')
assert.equal(await held(second, bare), 'papers')
assert.match(await page(yard.id), /papersTitle/)
const secondId = Number((await db.selectFrom('drones').select(['id']).where('farm_id', '=', yard.id).executeTakeFirst())!.id)
const form = { farm_id: yard.id, operator_registration_id: papers.operator_registration_id, insurance_until: papers.insurance_until, flight_permit: papers.flight_permit, flight_permit_until: papers.flight_permit_until }
assert.equal(ended(await submit(`/api/dashboard/drone/${secondId}/papers`, { ...form, insurance_until: inDays(-2) }, { token: owner.token })), `?farm=${yard.id}&e=papers`)
assert.equal(ended(await submit(`/api/dashboard/drone/${droneId}/papers`, form, { token: owner.token })), `?farm=${yard.id}&e=notfound`, 'not a drone of the other holding')
assert.equal(ended(await submit(`/api/dashboard/drone/${secondId}/papers`, form, { token: owner.token })), `?farm=${yard.id}&ok=papers`)
assert.equal(await held(second, { ...bare, state: 'charging' }), 'charging')
assert.equal(await held(second, { ...bare, battery_percent: 40 }), 'charging')
assert.equal(await held(second, { ...bare, longitude: place.longitude > 0 ? place.longitude - 179 : place.longitude + 179 }), 'too_far')
assert.equal(await held(second, { ...bare, hours_since_inspection: 5000 }), 'inspection')
sky = 'rain'
// Another spot in the same yard: the weather there has not been asked for yet.
assert.equal(await held(second, { ...bare, latitude: place.latitude + 0.012, hours_since_inspection: 4 }), 'weather')
sky = 'down'
assert.equal(await held(second, { ...bare, latitude: place.latitude - 0.012 }), 'weather_unknown')
sky = 'dry'
const off = await checkIn(second, bare)
assert(off.json.flight, JSON.stringify(off.json))

// 6. Halting the holding's flights calls a drone in the air back.
await db.updateTable('missions').set({ status: 'failed' }).where('id', '=', off.json.flight.missionId).execute()
assert.equal((await checkIn(second, { ...bare, state: 'in_flight', mission_id: off.json.flight.missionId })).json.returnHome, true)

// 7. A field without an outline is never flown blind.
const blank = await farmOf(owner.id, false)
await submit('/api/dashboard/drone/connect', { farm_id: blank.id, setup_code: 'WXYZ6789' }, { token: owner.token })
assert.equal(await held(keyOf('third'), machine('SN-3', { setup_code: 'WXYZ6789' })), 'no_outline')
assert.match(await page(blank.id), /outlinesMissing|no_outline/)

// 8. A choice the farmer made about a capability is kept when a drone is connected.
const picky = await farmOf(owner.id)
await db.insertInto('farm_capabilities').values({ farm_id: picky.id, feature_slug: 'plant-disease-detection', status: 'paused' } as any).execute()
await submit('/api/dashboard/drone/connect', { farm_id: picky.id, setup_code: 'PCKY2345' }, { token: owner.token })
await checkIn(keyOf('fourth'), machine('SN-4', { setup_code: 'PCKY2345' }))
const kept = await db.selectFrom('farm_capabilities').select(['status']).where('farm_id', '=', picky.id).where('feature_slug', '=', 'plant-disease-detection').execute()
assert.deepEqual(kept.map(row => row.status), ['paused'])

// 9. The open page hears about news; a stranger hears nothing.
const status = await read(`/api/dashboard/drone/status?farm_id=${home.id}`, owner.token)
assert.equal(status.status, 200)
assert.equal(((await status.json()) as any).data.drones[0].id, droneId)
assert.equal((await read(`/api/dashboard/drone/status?farm_id=${home.id}`, neighbour.token)).status, 403)

// 10. A drone gone quiet: its flight is booked again and the owner hears of it once.
const third = await checkIn(second, bare)
const missing = third.json.flight?.missionId as number
assert(missing, JSON.stringify(third.json))
const later = new Date(Date.now() + 25 * HOUR)
const watched = await watchDrones(later)
assert(watched.closed >= 1 && watched.emails >= 1, JSON.stringify(watched))
assert.equal((await db.selectFrom('missions').select(['status']).where('id', '=', missing).executeTakeFirst())!.status, 'failed')
assert.equal((await watchDrones(new Date(later.getTime() + HOUR))).emails, 0, 'one email, not one an hour')
await planCapabilityFlights(new Date(later.getTime() + HOUR), yard.id)
assert((await db.selectFrom('missions').select(['id']).where('farm_id', '=', yard.id).where('status', '=', 'scheduled').execute()).length > 0)
const notice = waitingDeliveries(yard.id)[0]!
for (const locale of ['en', 'de', 'nl'] as const) {
  const { text } = await composeSecurityAlertEmail({ facts: notice.payload as never, farmName: 'Hof', recipient: 'owner', locale, consoleUrl: 'https://openfarm.ing/dashboard/drone' })
  assert(text.includes('OF-') && !/\{\w+\}/.test(text), text)
}

// 10b. A drone that fell silent in the air can be let go after ten minutes, and its key ends with it.
await db.updateTable('drones').set({ status: 'in_flight', last_seen_at: new Date(Date.now() - 9 * 60_000).toISOString() } as any).where('id', '=', secondId).execute()
assert.equal(ended(await submit(`/api/dashboard/drone/${secondId}/disconnect`, { farm_id: yard.id }, { token: owner.token })), `?farm=${yard.id}&e=in_flight`)
await db.updateTable('drones').set({ last_seen_at: new Date(Date.now() - 11 * 60_000).toISOString() } as any).where('id', '=', secondId).execute()
assert.equal(ended(await submit(`/api/dashboard/drone/${secondId}/disconnect`, { farm_id: yard.id }, { token: owner.token })), `?farm=${yard.id}&ok=disconnected`)
assert.notEqual((await checkIn(second, bare)).status, 200, 'its key opens nothing any more')

// 11. Disconnected, its key is worthless and its history stays.
assert.equal(ended(await submit(`/api/dashboard/drone/${droneId}/disconnect`, { farm_id: home.id }, { token: owner.token })), `?farm=${home.id}&ok=disconnected`)
assert.equal((await checkIn(scout, machine('SN-1'))).status, 422)
assert.equal((await db.selectFrom('missions').select(['id']).where('drone_id', '=', droneId).where('status', '=', 'complete').execute()).length, flown)

// 12. A no-fly area drawn on the map goes to the drone and is flown around.
const pond = await farmOf(owner.id)
const survey = { ring: [at(100, 100), at(400, 100), at(400, 300), at(100, 300), at(100, 100)], holes: [], bbox: [...at(100, 100), ...at(400, 300)] }
const drawPond = (exclusions: string) => db.updateTable('fields').set({ world_geometry: JSON.stringify(survey), exclusions } as any).where('id', '=', pond.fieldId).execute()
const pondDrone = keyOf('pond')
const spot = machine('SN-5', { setup_code: 'PNDK2345' })
await drawPond('[{"label":"Pond"}]')
await submit('/api/dashboard/drone/connect', { farm_id: pond.id, setup_code: 'PNDK2345' }, { token: owner.token })
assert.equal(await held(pondDrone, spot), 'no_fly_unclear', 'an area nobody can place holds the drone')
assert.match(await page(pond.id), /hold\.no_fly_unclear/)
await drawPond(JSON.stringify([{ label: 'Pond', ring: [[0.4, 0.3], [0.6, 0.3], [0.6, 0.7], [0.4, 0.7]] }]))
const around = (await checkIn(pondDrone, spot)).json.flight
assert.equal(around.field.outline.holes.length, 1, 'the drone is told where it may not fly')
assert.equal(around.route.flown, 0)

// 13. After a landing to recharge it goes on where it was, whatever a late report says.
const whole = around.route.lines
const onIt = (state: string, linesFlown: number) => checkIn(pondDrone, { ...spot, state, mission_id: around.missionId, lines_flown: linesFlown })
assert.equal((await onIt('in_flight', 3)).json.returnHome, false)
const resumed = (await onIt('docked', 2)).json.flight
assert.deepEqual([resumed.missionId, resumed.route.flown], [around.missionId, 3])
assert.deepEqual(resumed.route.lines, whole.slice(3))
assert(resumed.route.estimatedMinutes <= around.route.estimatedMinutes)
assert.equal((await onIt('docked', 10_000)).json.flight.route.lines.length, 1, 'the last line stays until the result is in')
assert.equal((await onIt('docked', -1)).status, 422)
// A changed map is planned afresh.
await drawPond(JSON.stringify([{ ring: [[0.4, 0.3], [0.6, 0.3], [0.6, 0.9], [0.4, 0.9]] }]))
assert.equal((await checkIn(pondDrone, spot)).json.flight.route.flown, 0)
await drawPond('{')
assert.equal(await held(pondDrone, spot), 'no_fly_unclear', 'nor does a flight it already has go on over one')
await drawPond('[]')

// 14. A route longer than the light left waits for the morning, and one in the air comes home before dark.
const pondId = Number((await db.selectFrom('drones').select(['id']).where('farm_id', '=', pond.id).executeTakeFirst())!.id)
const pondRow = await db.selectFrom('drones').selectAll().where('id', '=', pondId).executeTakeFirst() as any
let sundown = new Date()
while (sunElevationDeg(sundown, place.latitude, place.longitude) >= 0)
  sundown = new Date(sundown.getTime() + 60_000)
const before = (minutes: number) => new Date(sundown.getTime() - minutes * 60_000)
const weatherAt = (now: Date) => (async () => Response.json({
  utc_offset_seconds: 0,
  current: { time: new Date(now.getTime() - 60_000).toISOString().slice(0, 16), interval: 900, temperature_2m: 18, relative_humidity_2m: 55, wind_speed_10m: 2, wind_gusts_10m: 3, precipitation: 0, cloud_cover: 20, visibility: 20_000, dew_point_2m: 8 },
  current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', relative_humidity_2m: '%', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', precipitation: 'mm', cloud_cover: '%', visibility: 'm', dew_point_2m: '°C' },
})) as unknown as typeof fetch
const orderAt = (now: Date) => nextOrder(pondRow, { now, fetchImpl: weatherAt(now) })
assert((await orderAt(before(70))).flight, 'six hectares fit in the light left')
const big = { ring: [at(100, 100), at(1100, 100), at(1100, 1100), at(100, 1100), at(100, 100)], holes: [] }
await db.updateTable('fields').set({ world_geometry: JSON.stringify(big) } as any).where('id', '=', pond.fieldId).execute()
assert.equal((await orderAt(before(70))).hold, 'night', 'a hundred hectares do not')
assert(((await orderAt(before(240))).flight?.route.estimatedMinutes ?? 0) > 60)
assert.equal(await mustReturn(pondRow, around.missionId, before(30)), false)
assert.equal(await mustReturn(pondRow, around.missionId, before(5)), true)

// One drone asking too often does not silence another behind the same router.
let refusals = 0
for (let i = 0; i < 40; i++)
  refusals += Number((await checkIn(keyOf('noisy'), machine('SN-6', { setup_code: 'NSYK2345' }))).status === 429)
assert(refusals >= 5, String(refusals))
assert.equal((await checkIn(keyOf('quiet'), machine('SN-7', { setup_code: 'QXTK2345' }))).status, 200)

// 15. The page names the flight the drone takes next: the day asked for, not the oldest booking.
const queue = await farmOf(owner.id)
const later2 = await db.insertInto('fields').values({ farm_id: queue.id, name: 'Asked for', slug: 'asked-for', crop: 'Wheat', hectares: 6, status: 'active', world_geometry: JSON.stringify(survey) } as any).returning(['id']).executeTakeFirst()
const book = (fieldId: number, planned_from: string) => db.insertInto('missions').values({ uuid: crypto.randomUUID(), farm_id: queue.id, field_id: fieldId, purpose: 'plant-disease-detection', status: 'scheduled', planned_from } as any).execute()
await book(queue.fieldId, inDays(3))
await book(Number(later2!.id), inDays(-1))
const order = await openFlights({ id: 0, farm_id: queue.id, payload: 'multispectral' }, new Date())
assert.deepEqual(order.map(flight => [flight.row.field_name, flight.due]), [['Asked for', true], [`Acker ${holdings}`, false]])

console.log(JSON.stringify({ oracle: 'drone-setup' }))
