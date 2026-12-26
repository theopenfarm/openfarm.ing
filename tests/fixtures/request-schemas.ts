import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { Auth } from '@stacksjs/auth'
import { assignRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { grantFarmTeamAccess } from '../../app/Support/team/access'

/**
 * What `GET /api/openapi.json` says a request must carry, against what the
 * server asks for: every POST whose action reads its body with
 * `parseAssessmentInput` is sent without each required field in turn, and with
 * the required ones alone.
 */
const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const pem = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
process.env.OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM = pem
process.env.HOLDING_MTLS_CA_CERT_PEM = pem

async function person(name: string): Promise<{ id: number, email: string, token: string }> {
  const email = `${name}@farm.test`
  const user = await db.insertInto('users').values({ name, email, password: 'not-a-production-password-1234', email_verified_at: new Date().toISOString() } as any).returningAll().executeTakeFirst()
  return { id: Number(user!.id), email, token: String((await Auth.loginUsingId(Number(user!.id)))!.token) }
}
// An owner who is also an administrator may send everything but a request for break-glass access.
const owner = await person('owner')
await db.unsafe('INSERT OR IGNORE INTO roles(name, guard_name) VALUES (\'admin\', \'web\')')
await assignRole({ id: owner.id }, 'admin')
const farmId = Number((await db.insertInto('farms').values({ user_id: owner.id, name: 'Contract farm', slug: 'contract-farm' }).returningAll().executeTakeFirst())!.id)
const ring = JSON.stringify({ ring: [[12, 48], [12.01, 48], [12.01, 48.01]], holes: [], bbox: [12, 48, 12.01, 48.01] })
const field = await db.insertInto('fields').values({ farm_id: farmId, name: 'Long field', slug: 'long-field', crop: 'grass', hectares: 5, latitude: 48, longitude: 12, exclusions: '[]', world_geometry: ring } as any).returningAll().executeTakeFirst()
const colleague = await person('colleague')
assert(grantFarmTeamAccess({ farmId, email: colleague.email, displayName: 'colleague', role: 'co_manager', invitedByUserId: owner.id }).ok)

async function call(path: string, body?: Record<string, unknown>, token = owner.token): Promise<{ status: number, body: any, text: string }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': 'http://localhost', 'Authorization': `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })) as Response
  const text = await response.text()
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : null, text }
}

interface Schema {
  type?: string
  title?: string
  const?: unknown
  enum?: unknown[]
  minimum?: number
  minItems?: number
  description?: string
  items?: Schema
  required?: string[]
  properties?: Record<string, Schema>
  oneOf?: Schema[]
  anyOf?: Schema[]
  dependentRequired?: Record<string, string[]>
}

function sample(schema: Schema): unknown {
  if (schema.const !== undefined)
    return schema.const
  if (schema.enum)
    return schema.enum[0]
  switch (schema.type) {
    case 'integer':
    case 'number': return schema.minimum ?? 1
    case 'boolean': return true
    case 'string': return schema.description?.startsWith('ISO 8601') ? '2026-01-05T08:00:00.000Z' : 'x'
    case 'array': return Array.from({ length: Math.max(1, schema.minItems ?? 0) }, () => sample(schema.items!))
    case 'object': return bodyOf(schema, schema.required ?? [])
    default: return { any: 1 }
  }
}
const bodyOf = (schema: Schema, keys: string[]) => Object.fromEntries(keys.map(key => [key, sample(schema.properties![key]!)]))
const without = (body: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(body).filter(([name]) => name !== key))

/** Every POST whose action calls the parser itself, from the source. */
const routes = readFileSync('routes/api.ts', 'utf8')
const paths: string[] = []
for (const file of new Glob('app/Actions/**/*.ts').scanSync('.')) {
  const parts = readFileSync(file, 'utf8').split(/^export (?:const|default) (\w+)/m)
  for (let i = 1; i < parts.length; i += 2) {
    if (!parts[i + 1]!.includes('parseAssessmentInput('))
      continue
    const route = routes.match(new RegExp(`route\\.(\\w+)\\(\\s*'([^']+)',\\s*(?:'[^']*/)?${parts[i]}\\b`))
    assert(route, `${file}: ${parts[i]} has a route`)
    if (route[1] !== 'get')
      paths.push(`/api${route[2]}`)
  }
}
assert(paths.length >= 41, `${paths.length} actions read their own body`)

const spec = (await call('/api/openapi.json')).body
/**
 * Refused with a 422 like the others, but for something the server looks at
 * first or in words that do not name the field: a device that is not enrolled, a
 * reason that is too short, a session or a grant that is not there.
 */
const UNNAMED = new Set([
  '/api/security/key-transparency proofSignatureBase64Url',
  '/api/security/break-glass request scope',
  '/api/security/break-glass approve grantId',
  '/api/security/break-glass revoke grantId',
  '/api/security/lone-worker check_in sessionId',
  '/api/security/lone-worker close sessionId',
  '/api/security/lone-worker end sessionId',
  '/api/security/lone-worker start ropsAndPtoChecked',
])
/** Whether a refusal asks for something this body leaves out. */
const asked = (answer: { status: number, text: string }, operation: Schema, body: Record<string, unknown>) => answer.status === 422
  && Object.keys(operation.properties!).some(key => !(key in body) && new RegExp(`\\b${key}\\b`).test(answer.text))

const problems: string[] = []
let refusals = 0
for (const path of paths.sort()) {
  const { required: bodyRequired, content } = spec.paths[path].post.requestBody
  const schema = content['application/json'].schema as Schema
  if (!schema.properties && !schema.oneOf) {
    problems.push(`${path} publishes no fields`)
    continue
  }
  for (const [index, operation] of (schema.oneOf ?? [schema]).entries()) {
    const name = [path, operation.title].filter(Boolean).join(' ')
    const token = name === '/api/security/break-glass request' ? colleague.token : owner.token
    const selector = Object.keys(operation.properties!).filter(key => operation.properties![key]!.const !== undefined)
    const required = (operation.required ?? []).filter(key => !selector.includes(key))
    const complete = { ...bodyOf(operation, selector), ...bodyOf(operation, required) }

    for (const key of required) {
      const answer = await call(path, without(complete, key), token)
      refusals++
      if (answer.status !== 422)
        problems.push(`${name} without ${key}: ${answer.status} ${answer.text.slice(0, 200)}`)
      else if (!UNNAMED.has(`${name} ${key}`) && !answer.text.includes(key))
        problems.push(`${name} without ${key} does not name it: ${answer.text.slice(0, 200)}`)
    }

    // One of several, and what a field brings with it.
    const alternatives = operation.anyOf ?? []
    if (alternatives.length > 0) {
      const neither = await call(path, complete, token)
      if (neither.status !== 422)
        problems.push(`${name} with none of its alternatives: ${neither.status}`)
    }
    const chosen = alternatives.at(-1)
    const enough = { ...complete, ...(chosen ? bodyOf({ properties: { ...operation.properties, ...chosen.properties } }, chosen.required!) : {}) }
    for (const [key, needs] of Object.entries(operation.dependentRequired ?? {})) {
      const full = { ...enough, ...bodyOf(operation, [key, ...needs]) }
      if (asked(await call(path, full, token), operation, full))
        problems.push(`${name} with ${key} asks for more than ${needs.join(', ')}`)
      for (const need of needs) {
        const answer = await call(path, without(full, need), token)
        if (answer.status !== 422 || !answer.text.includes(need))
          problems.push(`${name} with ${key} but no ${need}: ${answer.status} ${answer.text.slice(0, 200)}`)
      }
    }

    // The required fields are all it asks for, and the first operation is what happens without a name.
    for (const body of [enough, ...(index === 0 && schema.oneOf && !schema.required ? [selector.reduce(without, enough)] : [])]) {
      const answer = await call(path, body, token)
      if (asked(answer, operation, body) || answer.status >= 500)
        problems.push(`${name} with every required field: ${answer.status} ${answer.text.slice(0, 200)}`)
    }
  }
  const empty = await call(path, {})
  const enforced = empty.status === 422
  if (enforced !== bodyRequired)
    problems.push(`${path}: the body is ${bodyRequired ? '' : 'not '}required, but {} answers ${empty.status}`)
}
assert.deepEqual(problems, [])

// A rule of the ledger behind the endpoint: what a stage needs.
const lots = spec.paths['/api/agronomy/lots'].post.requestBody.content['application/json'].schema as Schema & { allOf: { if: Schema, then: Schema }[] }
const harvest = { lotCode: 'LOT-1', fieldId: Number(field!.id), stage: 'harvest' }
assert.deepEqual(lots.allOf.find(rule => rule.if.properties!.stage!.const === 'harvest')?.then.required, ['tonnes'])
assert.equal((await call('/api/agronomy/lots', harvest)).status, 422)
assert.equal((await call('/api/agronomy/lots', { ...harvest, tonnes: 12 })).status, 201)

console.log(JSON.stringify({ oracle: 'request-schemas', paths: paths.length, refusals }))
process.exit(0)
