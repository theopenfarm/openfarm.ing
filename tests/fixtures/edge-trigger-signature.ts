import assert from 'node:assert/strict'
import { createHmac, sign as ed25519, generateKeyPairSync } from 'node:crypto'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { answerEdge } from '../../app/Support/security/edge-auth'
import { enrollEdgeDevice, issueEdgeBootstrapToken, revokeEdgeDevice } from '../../app/Support/security/edge-enrollment'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/**
 * An edge hub signs triggers with its own holding's key, derived from the
 * deployment secret. The deployment secret itself, or another holding's key,
 * must never place a trigger on a holding.
 */
const secret = process.env.SECURITY_EDGE_WEBHOOK_SECRET
assert(secret, 'the fixture runs with an edge secret')

const farms: number[] = []
for (const tag of ['a', 'b']) {
  const owner = await db.insertInto('users').values({ name: `Owner ${tag}`, email: `edge-${tag}@example.test`, password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
  assert(owner?.id)
  const farm = await db.insertInto('farms').values({ user_id: owner.id, name: `Holding ${tag}`, slug: `edge-holding-${tag}` }).returningAll().executeTakeFirst()
  assert(farm?.id)
  farms.push(Number(farm.id))
}
const [a, b] = farms as [number, number]
const holdingKey = (farmId: number) => createHmac('sha256', secret).update(`openfarm.ing:edge:farm:${farmId}`, 'utf8').digest('hex')

let sequence = 0
async function post(farmId: number, key: string, message?: Record<string, unknown>): Promise<number> {
  const body = JSON.stringify(message ? { farm_id: farmId, ...message } : { farm_id: farmId, signals: [{ sensor_name: `Gate camera ${++sequence}`, kind: 'thermal_camera', zone_label: 'North yard gate', subject: 'unknown_vehicle', confidence: 0.9 }] })
  const ts = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', key).update(`${ts}.${body}`, 'utf8').digest('hex')
  const response = await serverResponse(new Request('http://localhost/api/security/triggers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-OpenFarming-Timestamp': ts, 'X-OpenFarming-Signature': `sha256=${signature}` },
    body,
  }))
  assert(response instanceof Response)
  return response.status
}
const incidents = async (farmId: number) => (await db.selectFrom('security_incidents').select(['id']).where('farm_id', '=', farmId).execute()).length

assert.equal(await post(a, secret), 401, 'the deployment secret is not a signing key')
assert.equal(await post(b, holdingKey(a)), 401, 'one holding\'s key cannot sign for another')
assert.equal(await incidents(a) + await incidents(b), 0, 'refused triggers leave nothing behind')

assert.equal(await post(a, holdingKey(a)), 201, 'the holding\'s own key is accepted')
assert.equal(await incidents(a), 1, 'the trigger lands on its own holding')
assert.equal(await incidents(b), 0)

// A message that says nothing raises nothing, and neither does one that names no real field.
const signals = [{ kind: 'gate_contact', zone_label: 'Lane', subject: 'human', confidence: 0.9 }]
for (const [message, why] of [
  [{}, 'empty'],
  [{ signals: [{ kind: 'gate_contact' }] }, 'no zone and no confidence'],
  [{ signals: [{ ...signals[0], confidence: 'high' }] }, 'a confidence that is no number'],
  [{ signals, field_id: 'north' }, 'a malformed field'],
] as Array<[Record<string, unknown>, string]>)
  assert.equal(await post(a, holdingKey(a), message), 422, why)
assert.equal(await incidents(a), 1)
assert.equal(await post(a, holdingKey(a), { signals }), 201)
assert.equal(await post(a, holdingKey(a), { signals: [{ ...signals[0], sensor_name: 'Second contact' }] }), 200, 'the same alarm again is counted, not raised')
assert.equal(await post(a, holdingKey(a), { test: true }), 201, 'a test of the alarm chain is asked for')
assert.equal(await incidents(a), 3)

// Gas over a slurry pit and a dry trough put animals and people at risk. A kind nobody knows is named, not swallowed.
for (const kind of ['slurry_gas', 'water_trough']) {
  assert.equal(await post(a, holdingKey(a), { signals: [{ kind, zone_label: `Barn ${kind}`, subject: 'alarm', confidence: 0.95 }] }), 201, kind)
  const raised = await db.selectFrom('security_incidents').select(['threat_kind']).where('farm_id', '=', a).orderBy('id', 'desc').limit(1).executeTakeFirst()
  assert.equal(raised?.threat_kind, 'barn_life_support', kind)
}
assert.equal(await post(a, holdingKey(a), { signals: [{ ...signals[0], kind: 'crystal_ball' }] }), 422)
assert.equal(await incidents(a), 5)

// A dock that never got its answer sends the very same request again. With the
// same idempotency key it gets the first answer; anything else is a replay.
const raw = JSON.stringify({ farm_id: b, signals: [{ ...signals[0], sensor_name: 'Retry contact' }] })
const stamp = String(Math.floor(Date.now() / 1000))
const sign = createHmac('sha256', holdingKey(b)).update(`${stamp}.${raw}`, 'utf8').digest('hex')
async function resend(key?: string): Promise<{ status: number, body: string }> {
  const response = await serverResponse(new Request('http://localhost/api/security/triggers', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-OpenFarming-Timestamp': stamp, 'X-OpenFarming-Signature': `sha256=${sign}`, ...(key ? { 'Idempotency-Key': key } : {}) }, body: raw }))
  assert(response instanceof Response)
  return { status: response.status, body: await response.text() }
}
const before = await incidents(b)
const firstAnswer = await resend('retry-key-0001')
assert.equal(firstAnswer.status, 201, firstAnswer.body)
const secondAnswer = await resend('retry-key-0001')
assert.deepEqual([secondAnswer.status, secondAnswer.body], [firstAnswer.status, firstAnswer.body], 'the retry gets the first answer')
assert.equal((await resend('retry-key-0002')).status, 409, 'another key is a replay')
assert.equal((await resend()).status, 409, 'and so is none')
assert.equal(await incidents(b), before + 1, 'one alarm, however often it was sent')

// An enrolled device signs with its own key, for its own holding, until it is revoked.
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const boot = issueEdgeBootstrapToken({ farmId: a, deviceClass: 'dock_v2', label: 'North dock' })
const signed = (text: string, key = privateKey) => ed25519(null, Buffer.from(text, 'utf8'), key).toString('base64url')
assert(enrollEdgeDevice({ bootstrapToken: boot.token, deviceId: 'dock-1', publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), challengeSignatureBase64Url: signed(`openfarming-edge-enroll:v1:${boot.token}:dock-1`) }).ok)
async function fromDevice(farmId: number, { key = privateKey, age = 0, name = 'Device contact' } = {}): Promise<number> {
  const body = JSON.stringify({ farm_id: farmId, signals: [{ ...signals[0], zone_label: name, sensor_name: name }] })
  const ts = String(Math.floor(Date.now() / 1000) - age)
  const response = await serverResponse(new Request('http://localhost/api/security/triggers', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-OpenFarming-Device': 'dock-1', 'X-OpenFarming-Timestamp': ts, 'X-OpenFarming-Signature': `ed25519=${signed(`${ts}.${body}`, key)}` }, body }))
  assert(response instanceof Response)
  return response.status
}
assert.equal(await fromDevice(a), 201)
assert.equal(await fromDevice(a), 409, 'the same message again is a replay')
assert.equal(await fromDevice(b), 401, 'another holding')
assert.equal(await fromDevice(a, { key: generateKeyPairSync('ed25519').privateKey, name: 'Forged' }), 401)
assert.equal(await fromDevice(a, { age: 400, name: 'Old' }), 401)
assert(revokeEdgeDevice(a, 'dock-1'))
assert.equal(await fromDevice(a, { name: 'After the end' }), 401, 'a revoked device is out at once')

// A request the server failed was not taken: the same one may come again.
const edge = (forgotten: string[]) => ({ kind: 'edge' as const, farmId: b, payload: null, headers: {}, forget: () => { forgotten.push('forgotten') } })
const kept: string[] = []
await answerEdge(edge(kept), async () => new Response(null, { status: 422 }))
assert.deepEqual(kept, [])
await answerEdge(edge(kept), async () => new Response(null, { status: 503 }))
await assert.rejects(answerEdge(edge(kept), async () => { throw new Error('disk full') }))
assert.equal(kept.length, 2)

console.log(JSON.stringify({ oracle: 'edge-trigger-signature' }))
