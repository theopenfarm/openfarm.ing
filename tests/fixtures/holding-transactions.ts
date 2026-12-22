import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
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

const origin = 'http://localhost'
const user = await db.insertInto('users').values({ name: 'Holding farmer', email: 'holding-farmer@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const cookie = `${authCookieName()}=${String(session.token)}`

async function post(path: string, body: Record<string, unknown>): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': cookie },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return response
}

async function count(sql: string, ...params: unknown[]): Promise<number> {
  const rows = await db.unsafe<{ n: number }>(sql, params)
  return Number(rows[0]?.n ?? 0)
}

// A field the database refuses to store, so a write can fail part-way through.
await db.unsafe(`CREATE TRIGGER refuse_exploding_field BEFORE INSERT ON fields WHEN NEW.name = 'Explode' BEGIN SELECT RAISE(ABORT, 'refused by fixture'); END`)

// 1. Onboarding creates the holding and its first field together.
const created = await post('/api/account/onboarding', { name: 'Hillside', region: 'Bavaria', segment: 'arable', hectares: 42, first_field_name: 'Top Ten', first_field_hectares: 6.5, first_field_crop: 'Spring barley' })
assert.equal(created.status, 201)
const { farmId } = await created.json() as { farmId: number }
assert(Number.isSafeInteger(farmId) && farmId > 0)
assert.equal(await count('SELECT COUNT(*) AS n FROM farms WHERE id = ? AND user_id = ?', farmId, Number(user.id)), 1)
assert.equal(await count(`SELECT COUNT(*) AS n FROM fields WHERE farm_id = ? AND name = 'Top Ten' AND status = 'active'`, farmId), 1)

// A holding's area is stated, never assumed: without one nothing is created.
const noArea = await post('/api/account/onboarding', { name: 'Unmeasured', region: 'Bavaria', segment: 'arable', first_field_name: 'Somewhere' })
assert.equal(noArea.status, 422, 'onboarding without hectares is refused')
assert.equal(await count(`SELECT COUNT(*) AS n FROM farms WHERE name = 'Unmeasured'`), 0, 'and no holding is created')

// The first field has its own area and no shape until one is imported.
const firstField = await db.selectFrom('fields').select(['hectares', 'boundary']).where('farm_id', '=', farmId).executeTakeFirst()
assert.deepEqual({ hectares: Number(firstField?.hectares), boundary: firstField?.boundary }, { hectares: 6.5, boundary: '[]' })
for (const area of [undefined, 0, 50]) {
  const badArea = await post('/api/account/onboarding', { name: 'Unmeasured', region: 'Bavaria', segment: 'arable', hectares: 42, first_field_name: 'Somewhere', first_field_crop: 'Rye', first_field_hectares: area })
  assert.equal(badArea.status, 422, `a first field with an area of ${area} is refused`)
}
assert.equal((await post('/api/account/onboarding', { name: 'Unmeasured', hectares: 42, first_field_name: 'Somewhere', first_field_hectares: 5 })).status, 422, 'no crop is assumed either')
assert.equal(await count(`SELECT COUNT(*) AS n FROM farms WHERE name = 'Unmeasured'`), 0, 'and no holding is created for it')

// ...and when the field cannot be stored, the holding is not left behind without it.
const refused = await post('/api/account/onboarding', { name: 'Lowland', region: 'Bavaria', segment: 'arable', hectares: 12, first_field_name: 'Explode', first_field_crop: 'Rye', first_field_hectares: 6.5 })
assert(refused.status >= 500, `a failed onboarding is reported as a failure, not ${refused.status}`)
assert.equal(await count(`SELECT COUNT(*) AS n FROM farms WHERE name = 'Lowland'`), 0, 'the holding is rolled back with its field')

// The 25-holding cap is counted inside the write, so requests at once cannot
// both take the last place. A deleted holding does not count against it.
for (let i = 0; i < 23; i++)
  await db.insertInto('farms').values({ user_id: Number(user.id), name: `Held ${i}`, slug: `held-${i}`, hectares: 1 }).execute()
await db.insertInto('farms').values({ user_id: Number(user.id), name: 'Sold', slug: 'sold', hectares: 1, deleted_at: new Date().toISOString() }).execute()
const racing = await Promise.all(['Last A', 'Last B', 'Last C'].map(name => post('/api/account/onboarding', { name, region: 'Bavaria', segment: 'arable', hectares: 5 })))
assert.deepEqual(racing.map(response => response.status).sort(), [201, 422, 422], 'one request takes the last place and the others are refused')
assert.equal(await count('SELECT COUNT(*) AS n FROM farms WHERE user_id = ? AND deleted_at IS NULL', Number(user.id)), 25, 'the account holds exactly the cap')

// 2. A parcel import stores every parcel...
function parcel(name: string, offset: number) {
  const x = 11 + offset * 0.01
  return { type: 'Feature', properties: { name }, geometry: { type: 'Polygon', coordinates: [[[x, 48], [x + 0.004, 48], [x + 0.004, 48.003], [x, 48.003], [x, 48]]] } }
}
const imported = await post('/api/dashboard/fields/import-geo', { farm_id: farmId, crop: 'Winter wheat', geometry: JSON.stringify({ type: 'FeatureCollection', features: [parcel('North Strip', 0), parcel('South Strip', 1)] }) })
assert.equal(imported.status, 201)
const body = await imported.json() as { count: number, data: { id: number, name: string }[] }
assert.equal(body.count, 2)
assert.deepEqual(body.data.map(row => row.name), ['North Strip', 'South Strip'])
assert(body.data.every(row => Number.isSafeInteger(row.id) && row.id > 0), 'each imported parcel reports its stored id')
assert.equal(await count(`SELECT COUNT(*) AS n FROM fields WHERE farm_id = ? AND name IN ('North Strip', 'South Strip')`, farmId), 2)

// Sent again with a corner written less exactly and the ring started elsewhere, only the new parcel is added.
const again = parcel('North Strip, exported again', 0)
again.geometry.coordinates = [[[11.004, 48.003], [11, 48.003], [11.0000008, 48], [11.004, 48], [11.004, 48.003]]]
const second = await post('/api/dashboard/fields/import-geo', { farm_id: farmId, crop: 'Rye', geometry: JSON.stringify({ type: 'FeatureCollection', features: [again, parcel('West Strip', 5), parcel('West Strip twice', 5)] }) })
const added = await second.json() as { count: number, skipped: { name: string, fieldId: number }[] }
assert.deepEqual([second.status, added.count, added.skipped.map(row => row.name)], [201, 1, ['North Strip, exported again', 'West Strip twice']])
assert.equal(added.skipped[0]!.fieldId, body.data[0]!.id)
const nothingNew = await post('/api/dashboard/fields/import-geo', { farm_id: farmId, crop: 'Rye', geometry: JSON.stringify(parcel('North Strip', 0)) })
assert.deepEqual([nothingNew.status, ((await nothingNew.json()) as { count: number }).count], [200, 0])

// ...or none of them.
const partial = await post('/api/dashboard/fields/import-geo', { farm_id: farmId, crop: 'Winter wheat', geometry: JSON.stringify({ type: 'FeatureCollection', features: [parcel('East Strip', 2), parcel('Explode', 3)] }) })
assert(partial.status >= 500, `a failed import is reported as a failure, not ${partial.status}`)
assert.equal(await count(`SELECT COUNT(*) AS n FROM fields WHERE name = 'East Strip'`), 0, 'the parcel before the failure is rolled back too')

console.log(JSON.stringify({ oracle: 'holding-transactions', onboarding: true, onboardingRollback: true, holdingCap: true, parcels: true, parcelRollback: true }))
