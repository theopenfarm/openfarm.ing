import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { daylitPlace } from '../support/daylight'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const user = await db.insertInto('users').values({ name: 'Farmer', email: 'weather-lock@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)

// A second connection that gives up at once, as another part of the app would
// after its wait: it can only write while nobody holds the write lock.
const other = new Database(privateDatabase, { readwrite: true })
other.exec('PRAGMA busy_timeout = 0')
// Each forecast is cached by place, so the blocks and the later moves of block 1 lie apart.
const sun = daylitPlace()
other.exec(`
  INSERT INTO farms(id, name, slug, user_id) VALUES (1, 'Hill farm', 'hill-farm', ${Number(user.id)});
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, boundary, gates, latitude, longitude) VALUES
    (1, 1, 'Top', 'top', 'grass', 4, '[[0,0],[1,0],[1,0.5],[0,0.5]]', '[{"toFieldId":2,"x":0.5,"y":0.5}]', ${sun.latitude}, ${sun.longitude}),
    (2, 1, 'Bottom', 'bottom', 'grass', 4, '[[0,0.5],[1,0.5],[1,1],[0,1]]', '[{"toFieldId":1,"x":0.5,"y":0.5}]', ${sun.latitude + 1}, ${sun.longitude}),
    (3, 1, 'Side', 'side', 'grass', 4, '[[1,0],[2,0],[2,1],[1,1]]', '[]', ${sun.latitude + 2}, ${sun.longitude});
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES (1, 1, 1, 'Ewes', 'ewes', 40);
  INSERT INTO farm_capabilities(farm_id, feature_slug, status) VALUES (1, 'automated-herding', 'active');
`)

let fetches = 0
let gust = 4
let duringFetch: () => void = () => {}
globalThis.fetch = (async (input: unknown) => {
  assert.match(String(input), /open-meteo/, 'only the forecast is fetched')
  fetches++
  other.exec('BEGIN IMMEDIATE')
  other.exec('COMMIT')
  duringFetch()
  return Response.json({
    utc_offset_seconds: 0,
    current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', relative_humidity_2m: '%', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', precipitation: 'mm', cloud_cover: '%', visibility: 'm', dew_point_2m: '°C' },
    current: { time: new Date(Date.now() - 60_000).toISOString().slice(0, 16), interval: 900, temperature_2m: 14.5, relative_humidity_2m: 60, wind_speed_10m: 3, wind_gusts_10m: gust, precipitation: 0, cloud_cover: 40, visibility: 20000, dew_point_2m: 7 },
  })
}) as unknown as typeof fetch

const origin = 'http://localhost'
async function post(path: string, body: Record<string, unknown>, key: string): Promise<{ status: number, body: any }> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${session!.token}`, 'Idempotency-Key': key },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json() }
}
const snapshot = () => JSON.parse(String((other.query('SELECT weather_snapshot FROM herd_moves ORDER BY id DESC LIMIT 1').get() as any).weather_snapshot))

// The forecast is read with the write lock free, even though the key runs the
// whole request in one transaction, and it is what the locked check judged.
const planned = await post('/api/herding/plan', { herd_id: 1, to_field_id: 2, reason: 'rotation' }, 'plan-key-0001')
assert.equal(planned.status, 201, JSON.stringify(planned.body))
assert.equal(fetches, 1)
assert.equal(snapshot().temperatureC, 14.5)
const moveId = Number(planned.body.data.id)

// A forecast that fails is asked for once, before the lock, and not again
// inside it; without readings nothing is authorised.
other.exec(`UPDATE fields SET latitude = ${sun.latitude + 3} WHERE id = 1`)
duringFetch = () => { throw new Error('forecast service down') }
const unread = await post(`/api/herding/${moveId}/authorise`, {}, 'auth-key-0000')
assert.equal(unread.status, 422, JSON.stringify(unread.body))
assert.equal(fetches, 2, 'one request, one fetch')
fetches = 1

// The mob is put on another block while the forecast is read: that forecast
// says nothing about where it now stands, so nothing is authorised on it.
other.exec(`UPDATE fields SET latitude = ${sun.latitude + 4} WHERE id = 1`)
duringFetch = () => { other.exec('UPDATE herds SET field_id = 3 WHERE id = 1') }
const moved = await post(`/api/herding/${moveId}/authorise`, {}, 'auth-key-0001')
assert.equal(fetches, 2)
assert.equal(moved.status, 409, JSON.stringify(moved.body))
assert.equal((other.query('SELECT status FROM herd_moves').get() as any).status, 'planned')

other.exec(`UPDATE herds SET field_id = 1 WHERE id = 1; UPDATE fields SET latitude = ${sun.latitude + 5} WHERE id = 1`)
duringFetch = () => {}
const authorised = await post(`/api/herding/${moveId}/authorise`, {}, 'auth-key-0002')
assert.equal(authorised.status, 200, JSON.stringify(authorised.body))
assert.equal(fetches, 3)
assert.equal(snapshot().windSpeedMs, 3)
assert.equal((other.query('SELECT status FROM herd_moves').get() as any).status, 'authorised')

// Started half an hour later, the drive is judged on the weather of now, read with the lock free as well.
other.exec(`UPDATE herd_moves SET authorised_at = '${new Date(Date.now() - 30 * 60_000).toISOString()}'; UPDATE fields SET latitude = ${sun.latitude + 6} WHERE id = 1`)
other.exec('UPDATE herds SET field_id = 1 WHERE id = 1')
gust = 9.4
const windy = await post(`/api/herding/${moveId}/start`, {}, 'start-key-0001')
assert.equal(windy.status, 409, JSON.stringify(windy.body))
assert.match(JSON.stringify(windy.body), /Wind 9\.4 m/)
gust = 4
other.exec(`UPDATE fields SET latitude = ${sun.latitude + 7} WHERE id = 1`)
const off = await post(`/api/herding/${moveId}/start`, {}, 'start-key-0002')
assert.equal(off.status, 200, JSON.stringify(off.body))
assert.equal(snapshot().windGustMs, 4)
assert.equal(fetches, 5)

other.close()
console.log(JSON.stringify({ oracle: 'drive-weather-lock', fetches }))
