import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const user = await db.insertInto('users').values({ name: 'Farmer', email: 'recount@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)

// A drive broken off part way: the mob stands on no block until it is counted.
const store = new Database(privateDatabase, { readwrite: true })
store.exec(`
  INSERT INTO farms(id, name, slug, user_id) VALUES (1, 'Hill farm', 'hill-farm', ${Number(user.id)});
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Top', 'top', 'grass', 4), (2, 1, 'Bottom', 'bottom', 'grass', 4);
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count, status) VALUES (1, 1, NULL, 'Ewes', 'ewes', 40, 'moving');
  INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, status, started_at, head_before) VALUES (1, 1, 1, 1, 2, 'aborted', '2026-12-20T08:00:00.000Z', 40);
`)
const herd = () => store.query('SELECT head_count, status, field_id, pressure_profile FROM herds').get()

const origin = 'http://localhost'
async function post(path: string, body: Record<string, unknown>): Promise<{ status: number, body: any }> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${session!.token}` },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json() }
}

// The count that set out stays until the recount; everything else can change.
const refused = await post('/api/dashboard/herds/1', { farm_id: 1, head_count: 38, pressure_profile: 'calm' })
assert.equal(refused.status, 409, JSON.stringify(refused.body))
assert.deepEqual(herd(), { head_count: 40, status: 'moving', field_id: null, pressure_profile: 'standard' })
assert.equal((await post('/api/dashboard/herds/1', { farm_id: 1, head_count: 40, pressure_profile: 'calm' })).status, 200)
for (const change of [{ field_id: 1 }, { status: 'housed' }])
  assert.equal((await post('/api/dashboard/herds/1', { farm_id: 1, ...change })).status, 409)

// A herd corrected before that rule existed can still be counted back in.
store.exec('UPDATE herds SET head_count = 38')
const recount = await post('/api/herding/1/complete', { confirmed_field_id: 2, confirmed_head: 37 })
assert.equal(recount.status, 200, JSON.stringify(recount.body))
assert.deepEqual(herd(), { head_count: 37, status: 'grazing', field_id: 2, pressure_profile: 'calm' })
assert.match(String((store.query('SELECT summary FROM herd_moves').get() as { summary: string }).summary), /37 of 40 on block 2, 3 missing/)

// Back on a block, the count is the farmer's to correct again.
assert.equal((await post('/api/dashboard/herds/1', { farm_id: 1, head_count: 39 })).status, 200)
assert.deepEqual(herd(), { head_count: 39, status: 'grazing', field_id: 2, pressure_profile: 'calm' })
// The register gives the head counted for each drive, and leaves out one that never set out.
store.exec(`INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, status, head_before, completed_at) VALUES (2, 1, 1, 2, 1, 'rejected', 39, '2026-12-21T08:00:00.000Z')`)
const register = async () => {
  const response = await serverResponse(new Request(`${origin}/api/herding/register-export?farm_id=1&format=json`, { headers: { Accept: 'application/json', Cookie: `${authCookieName()}=${session!.token}` } }))
  assert(response instanceof Response)
  return ((await response.json()) as any).rows.map((row: any) => [row.moveId, row.headCount, row.missing])
}
assert.deepEqual(await register(), [[1, 37, 3]])

// Not one animal found: said outright, never read into a 0, and the route is free again.
store.exec(`UPDATE herds SET status = 'moving', field_id = NULL; INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, status, started_at, head_before) VALUES (3, 1, 1, 2, 1, 'aborted', '2026-12-22T08:00:00.000Z', 39)`)
assert.equal((await post('/api/herding/3/complete', { confirmed_field_id: 1, confirmed_head: 0 })).status, 409)
assert.equal((await post('/api/herding/3/complete', { confirmed_head: 0, confirmed_none: true })).status, 200)
assert.deepEqual(herd(), { head_count: 0, status: 'archived', field_id: null, pressure_profile: 'calm' })
assert.deepEqual(await register(), [[3, 0, 39], [1, 37, 3]])
store.close()

console.log(JSON.stringify({ oracle: 'herd-recount', recountOpen: true }))
