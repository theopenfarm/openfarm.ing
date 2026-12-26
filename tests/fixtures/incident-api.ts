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

const farms: number[] = []
let cookie = ''
for (const tag of ['a', 'b']) {
  const user = await db.insertInto('users').values({ name: tag, email: `${tag}@incidents.test`, password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
  const farm = await db.insertInto('farms').values({ user_id: Number(user!.id), name: tag, slug: `incidents-${tag}`, hectares: 10 }).returningAll().executeTakeFirst()
  farms.push(Number(farm!.id))
  cookie ||= `${authCookieName()}=${String((await Auth.loginUsingId(Number(user!.id)))!.token)}`
}
const incident = async (farm_id: number, threat_kind: string, created_at = new Date().toISOString(), status = 'open') => Number((await db.insertInto('security_incidents').values({ farm_id, threat_kind, subject: 'test', severity: 'high', status, zone_label: 'Yard', created_at } as any).returning(['id']).executeTakeFirst())!.id)
const intruder = await incident(farms[0]!, 'intruder')
const closed = await incident(farms[0]!, 'fence_fault', undefined, 'resolved')
const duress = await incident(farms[0]!, 'duress_coercion')
const foreign = await incident(farms[1]!, 'intruder')

async function get(path: string, signedIn = true): Promise<{ status: number, body: any }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, { headers: { Accept: 'application/json', ...(signedIn ? { Cookie: cookie } : {}) } }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json().catch(() => null) }
}
const listed = async (query = '') => (await get(`/api/security-incidents${query}`)).body.data.map((row: { id: number }) => row.id)
assert.deepEqual(await listed(), [closed, intruder], 'newest first, without the alarm and without other holdings')
assert.deepEqual(await listed('?status=resolved'), [closed])
assert.deepEqual(await listed('?sort=id'), [intruder, closed])
assert.deepEqual(await listed('?threat_kind=duress_coercion'), [], 'asking for it by name finds nothing')
const { data, ...pages } = (await get('/api/security-incidents?per_page=1&page=2&with_count=true&sort=-id')).body
assert.equal(data[0].id, intruder)
const url = (page: number) => `/api/security-incidents?per_page=1&page=${page}&with_count=true&sort=-id`
assert.deepEqual(pages, { current_page: 2, per_page: 1, from: 2, to: 2, has_more_pages: false, prev_page_url: url(1), next_page_url: null, total: 2, last_page: 2, first_page_url: url(1), last_page_url: url(2) })
assert.deepEqual((await get('/api/security-incidents?fields=id,status&per_page=1')).body.data, [{ id: closed, status: 'resolved' }])

const one = await get(`/api/security-incidents/${intruder}`)
assert.equal(one.status, 200)
for (const column of ['uuid', 'farm_id', 'zone_label', 'response_log', 'legal_hold', 'evidence_sha256', 'created_at'])
  assert(column in one.body.data, column)
for (const id of [duress, foreign, 999_999, 'abc'])
  assert.equal((await get(`/api/security-incidents/${id}`)).status, 404, String(id))
assert.equal((await get('/api/security-incidents', false)).status, 401)
assert.equal((await get(`/api/security-incidents/${intruder}`, false)).status, 401)
console.log(JSON.stringify({ oracle: 'incident-api' }))
