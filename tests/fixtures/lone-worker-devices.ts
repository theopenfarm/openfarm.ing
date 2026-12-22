import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { evaluateLoneWorkerCheckIns, startLoneWorkerSession } from '../../app/Support/security/lone-worker-safety'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const user = await db.insertInto('users').values({ name: 'Solo farmer', email: 'solo-farmer@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const farm = await db.insertInto('farms').values({ user_id: Number(user.id), name: 'Solo', slug: 'solo', hectares: 40 }).returning(['id']).executeTakeFirst()
const farmId = Number(farm?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const cookie = `${authCookieName()}=${String(session.token)}`

async function lone(body: Record<string, unknown>): Promise<{ status: number, json: any }> {
  const response = await serverResponse(new Request('http://localhost/api/security/lone-worker', {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Cookie': cookie, 'Origin': 'http://localhost', 'Sec-Fetch-Site': 'same-origin' },
    body: JSON.stringify({ farm_id: farmId, ...body }),
  }))
  assert(response instanceof Response)
  return { status: response.status, json: await response.json().catch(() => null) }
}

const setup = { taskType: 'remote_pasture_fencing', locationLabel: 'Hill paddock', ropsAndPtoChecked: true }
const started = await lone({ operation: 'start', ...setup })
assert.equal(started.status, 201, JSON.stringify(started.json))
const someoneElse = startLoneWorkerSession({ farmId, workerId: 'colleague@example.test', taskType: 'night_harvest', locationLabel: 'North field', ropsAndPtoChecked: true })
assert(someoneElse.ok)

// Another device learns who is asking, so it can pick out this person's own shift.
const list = await lone({ operation: 'list' })
assert.equal(list.json.data.worker, 'solo-farmer@example.test')
const own = list.json.data.sessions.filter((s: any) => s.workerId === list.json.data.worker && s.status !== 'closed')
assert.deepEqual(own.map((s: any) => s.id), [started.json.data.id])

// Installed apps send `end`. The shift closes, and its timer never becomes an alarm.
const ended = await lone({ operation: 'end', sessionId: own[0].id })
assert.equal(ended.status, 200, JSON.stringify(ended.json))
assert.equal(ended.json.data.status, 'closed')
const later = evaluateLoneWorkerCheckIns(farmId, Date.now() + 3 * 3_600_000)
assert.deepEqual(later.overdueSessions.map(s => s.workerId), ['colleague@example.test'])

// An operation the server does not know is refused, and starts nothing.
const before = (await lone({ operation: 'list' })).json.data.sessions.length
assert.equal((await lone({ operation: 'finish', ...setup })).status, 422)
assert.equal((await lone({ operation: 'list' })).json.data.sessions.length, before)

console.log(JSON.stringify({ oracle: 'lone-worker-devices', shared: true, ended: true }))
