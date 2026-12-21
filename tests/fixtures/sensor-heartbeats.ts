import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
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

const { checkSensorHeartbeats } = await import('../../app/Support/security/incidents')
const { seedSecurityBaselineForFarm } = await import('../../app/Support/security/seed')

/**
 * Starter sensors are never flagged before their edge dock reports. A signed
 * heartbeat marks a sensor heard from and brings an offline one back; the
 * watchdog flags a sensor that reported and went quiet, and two such sensors
 * on one holding raise one possible-jamming incident.
 */
const secret = process.env.SECURITY_EDGE_WEBHOOK_SECRET
assert(secret, 'the fixture runs with an edge secret')

const farms: number[] = []
for (const tag of ['a', 'b']) {
  const owner = await db.insertInto('users').values({ name: `Owner ${tag}`, email: `beat-${tag}@example.test`, password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
  assert(owner?.id)
  const farm = await db.insertInto('farms').values({ user_id: owner.id, name: `Holding ${tag}`, slug: `beat-holding-${tag}` }).returningAll().executeTakeFirst()
  assert(farm?.id)
  farms.push(Number(farm.id))
}
const [a, b] = farms as [number, number]
const seededAt = new Date(Date.now() - 2 * 3_600_000)
await seedSecurityBaselineForFarm(a, seededAt)
await seedSecurityBaselineForFarm(b, seededAt)

const sensorsOf = async (farmId: number) => await db.selectFrom('security_sensors').select(['id', 'status', 'last_heartbeat_at', 'last_reading', 'battery_percent'])
  .where('farm_id', '=', farmId).orderBy('id', 'asc').execute() as Array<{ id: number, status: string, last_heartbeat_at: string | null, last_reading: string, battery_percent: number }>
const incidents = async (farmId: number) => (await db.selectFrom('security_incidents').select(['id']).where('farm_id', '=', farmId).execute()).length

const seeded = await sensorsOf(a)
assert(seeded.length >= 3, 'the starter sensors are seeded')
assert(seeded.every(s => s.last_heartbeat_at === null && s.status === 'online' && s.last_reading === ''), 'starter sensors carry no heartbeat or invented reading')

let result = await checkSensorHeartbeats(new Date())
assert.deepEqual(result, { flaggedOffline: 0, jammingAlerts: 0 }, 'a sensor that never reported is not flagged offline')
assert.equal(await incidents(a), 0, 'and raises no jamming incident')

const holdingKey = (farmId: number) => createHmac('sha256', secret).update(`openfarm.ing:edge:farm:${farmId}`, 'utf8').digest('hex')
async function beat(farmId: number, key: string, sensors: unknown[]): Promise<{ status: number, body: any }> {
  const body = JSON.stringify({ farm_id: farmId, sensors })
  const ts = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', key).update(`${ts}.${body}`, 'utf8').digest('hex')
  const response = await serverResponse(new Request('http://localhost/api/security/heartbeats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-OpenFarming-Timestamp': ts, 'X-OpenFarming-Signature': `sha256=${signature}` },
    body,
  }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.json().catch(() => null) }
}

const [first, second] = seeded as [typeof seeded[0], typeof seeded[0]]
const otherSensor = (await sensorsOf(b))[0]!

const unsigned = await serverResponse(new Request('http://localhost/api/security/heartbeats', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
  body: JSON.stringify({ farm_id: a, sensors: [{ sensor_id: first.id }] }),
}))
assert(unsigned instanceof Response)
assert.equal(unsigned.status, 401, 'only an edge dock may post heartbeats')
assert.equal((await beat(a, secret, [{ sensor_id: first.id }])).status, 401, 'the deployment secret is not a signing key')
assert.equal((await beat(a, holdingKey(a), [{ sensor_id: first.id, battery_percent: 140 }])).status, 422, 'an impossible battery level is refused')

const sent = await beat(a, holdingKey(a), [
  { sensor_id: first.id, reading: 'closed', battery_percent: 81 },
  { sensor_id: second.id },
  { sensor_id: otherSensor.id },
])
assert.equal(sent.status, 200)
assert.equal(sent.body.recorded, 2)
assert.deepEqual(sent.body.unknown, [otherSensor.id], 'another holding\'s sensor is ignored')
const afterBeat = await sensorsOf(a)
assert.equal(afterBeat[0]!.last_reading, 'closed')
assert.equal(Number(afterBeat[0]!.battery_percent), 81)
assert(afterBeat[0]!.last_heartbeat_at && afterBeat[1]!.last_heartbeat_at, 'both reporting sensors are heard from')
assert.equal(afterBeat[2]!.last_heartbeat_at, null)
assert.equal((await sensorsOf(b))[0]!.last_heartbeat_at, null, 'the other holding\'s sensor is untouched')

result = await checkSensorHeartbeats(new Date())
assert.deepEqual(result, { flaggedOffline: 0, jammingAlerts: 0 }, 'fresh heartbeats keep sensors online')

// Twenty minutes of silence: both reporting sensors drop together.
result = await checkSensorHeartbeats(new Date(Date.now() + 20 * 60_000))
assert.equal(result.flaggedOffline, 2)
const dropped = await sensorsOf(a)
assert.deepEqual(dropped.slice(0, 3).map(s => s.status), ['offline', 'offline', 'online'], 'only sensors that reported and went quiet are flagged')
result = await checkSensorHeartbeats(new Date(Date.now() + 40 * 60_000))
assert.equal(result.flaggedOffline, 0, 'a sensor already offline is not flagged twice')

const back = await beat(a, holdingKey(a), [{ sensor_id: first.id }])
assert.equal(back.body.backOnline, 1)
assert.equal((await sensorsOf(a))[0]!.status, 'online', 'a heartbeat brings an offline sensor back online')

console.log(JSON.stringify({ oracle: 'sensor-heartbeats' }))
