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

// A holding with a legacy zone and permit kept beside the current ones, as
// migration 184 leaves them for the operator to review.
const user = await db.insertInto('users').values({ name: 'Versions', email: 'versions@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const farm = await db.insertInto('farms').values({ user_id: Number(user.id), name: 'Versioned', slug: 'versioned', hectares: 10 }).returningAll().executeTakeFirst()
assert(farm?.id)
const farmId = Number(farm.id)
await db.unsafe(`INSERT INTO perimeter_zones(id, farm_id, name, superseded_by_id) VALUES (1, ?, 'Current zone', NULL), (2, ?, 'Legacy zone', 1)`, [farmId, farmId])
await db.unsafe(`INSERT INTO security_permits(id, farm_id, sora_permit_ref, superseded_by_id) VALUES (1, ?, 'CURRENT', NULL), (2, ?, 'LEGACY', 1)`, [farmId, farmId])
const session = await Auth.loginUsingId(Number(user.id))
assert(session)

async function list(path: string): Promise<Array<Record<string, unknown>>> {
  const response = await serverResponse(new Request(`http://localhost${path}`, { headers: { Accept: 'application/json', Cookie: `${authCookieName()}=${String(session!.token)}` } }))
  assert(response instanceof Response)
  assert.equal(response.status, 200, `${path} answers`)
  const body = await response.json() as { data: Array<Record<string, unknown>> }
  return body.data
}

// Both versions are listed, and each says whether it is the one in force.
for (const path of ['/api/perimeter-zones', '/api/security-permits']) {
  const data = await list(path)
  assert.deepEqual(data.map(row => [row.id, row.superseded_by_id]).sort(), [[1, null], [2, 1]], `${path} marks the version in force`)
}
console.log(JSON.stringify({ oracle: 'security-versions-api', versions: true }))
