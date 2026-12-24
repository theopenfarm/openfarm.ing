import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { watch } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import Farm from '../../app/Models/Farm'
import Field from '../../app/Models/Field'
import { planningWorkerBundle, resolvePlanningWorker } from '../../app/Support/drone/planning-worker'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase)
assert.equal(database.connections?.sqlite.database, privateDatabase)
const sampleFile = process.env.FARM_DRONE_WORKER_TEST_DECLARATION
assert(sampleFile)
const sampleText = await Bun.file(sampleFile).text()
const sample = JSON.parse(sampleText)
assert.equal(sample.version, 1)
assert.equal(sample.operation, 'agriculture-observation-plan')
assert(process.env.FARM_DRONE_WORKER_PATH || process.env.FARM_DRONE_WORKER_BUNDLE === '1')

mail.fake()
await injectGlobalAutoImports()

async function tenant(index: number) {
  const user = await db.insertInto('users').values({
    name: `Private operator ${index}`, email: `planning-operator-${index}@example.test`, password: 'not-a-production-password-1234',
  }).returningAll().executeTakeFirstOrThrow()
  const session = await Auth.loginUsingId(user.id)
  assert(session)
  const farm = await Farm.create({ name: `Private farm ${index}`, slug: `planning-farm-${index}`, user_id: user.id })
  const field = await Field.create({ farm_id: farm.id, name: `Private field ${index}`, slug: `planning-field-${index}`, crop: 'Fictional crop', hectares: 123, status: 'active' })
  assert(farm.id && field.id)
  return { user: user.id, token: String(session.token), farmId: farm.id, fieldId: field.id }
}

const first = await tenant(1), second = await tenant(2)
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const response = await serverResponse(request)
    assert(response instanceof Response)
    return response
  },
})
try {
  const csrfSeed = await fetch(new URL('/api/csrf', server.url), { headers: { Accept: 'application/json' } })
  const csrf = csrfSeed.headers.getSetCookie().find(value => value.startsWith('X-CSRF-Token='))?.split(';')[0]?.slice('X-CSRF-Token='.length)
  assert(csrf, 'Native router must issue a CSRF token')
  const post = async (raw: string, token = first.token, includeCsrf = true, extra: Record<string, string> = {}) => {
    const headers = new Headers({ Accept: 'application/json', 'Content-Type': 'application/json', ...extra })
    headers.set('Cookie', [`X-CSRF-Token=${csrf}`, token ? `${authCookieName()}=${token}` : ''].filter(Boolean).join('; '))
    if (includeCsrf)
      headers.set('X-CSRF-Token', csrf)
    return fetch(new URL('/api/agriculture/planning-preview', server.url), { method: 'POST', headers, body: raw })
  }
  function requestFor({ farmId, fieldId }: { farmId: number, fieldId: number }) {
    return JSON.stringify({ ...sample, context: { ...sample.context, farmId, fieldId } })
  }

  const input = requestFor(first)
  const choices = async (token: string) => fetch(new URL('/api/agriculture/planning-fields', server.url), { headers: { Cookie: token ? `${authCookieName()}=${token}` : '' } })
  assert.equal((await choices('')).status, 401)
  const owned = await choices(first.token)
  assert.equal(owned.status, 200, await owned.clone().text())
  assert.match(owned.headers.get('cache-control') ?? '', /private, no-store/)
  assert.deepEqual((await owned.json()).data.map((field: { fieldId: number }) => field.fieldId), [first.fieldId])
  const browser = process.env.FARM_DRONE_WORKER_BROWSER === '1'
    ? (await import('./farmer-planning-browser')).verifyFarmerPlanningBrowser
    : undefined
  if (browser) {
    await Field.create({ farm_id: first.farmId, name: 'Archived field', slug: 'browser-archived-field', crop: 'Fictional crop', hectares: 3, status: 'archived' })
    const { listPlanningFields } = await import('../../app/Support/drone/planning-fields')
    assert.deepEqual((await listPlanningFields(first.user)).map(field => field.fieldId), [first.fieldId])
    if (!process.env.FARM_DRONE_WORKER_COLLECTION_DECLARATION)
      await browser(server.url, first, second, requestFor)
  }
  assert.equal((await post(input, '', true)).status, 401)
  assert.equal((await post(input, first.token, false)).status, 403)
  // A bearer header does not excuse a request the sign-in cookie could authorize.
  assert.equal((await post(input, first.token, false, { Authorization: 'Bearer irrelevant' })).status, 403)
  assert.equal((await post(input, '', false, { Authorization: 'Bearer irrelevant' })).status, 401)
  assert.equal((await post(requestFor(second))).status, 404)
  assert.equal((await post(requestFor({ farmId: first.farmId, fieldId: second.fieldId }))).status, 404)
  assert.equal((await post(`\uFEFF${input}`)).status, 400)
  assert.equal((await post(`{"version":1,${input.slice(1)}`)).status, 400)
  assert.equal((await post(' '.repeat(262145))).status, 413)
  const digest = process.env.FARM_DRONE_WORKER_SHA256
  assert(digest)
  const manifestPath = join(planningWorkerBundle, 'manifest.json')
  const originalManifest = process.env.FARM_DRONE_WORKER_BUNDLE === '1' ? await readFile(manifestPath, 'utf8') : undefined
  const badDigest = '0'.repeat(64)
  try {
    if (originalManifest)
      await writeFile(manifestPath, JSON.stringify({ ...JSON.parse(originalManifest), sha256: badDigest }))
    else
      process.env.FARM_DRONE_WORKER_SHA256 = badDigest
    assert.equal((await post(input)).status, 503)
  }
  finally {
    if (originalManifest)
      await writeFile(manifestPath, originalManifest)
    else
      process.env.FARM_DRONE_WORKER_SHA256 = digest
  }

  const result = await post(input)
  assert.equal(result.status, 200, await result.clone().text())
  assert.match(result.headers.get('cache-control') ?? '', /private, no-store/)
  const resultBody = await result.json()
  assert.equal(resultBody.data.status, 'planned')
  assert.equal(resultBody.data.source.sha256, createHash('sha256').update(input).digest('hex'))
  assert.equal(resultBody.data.context.fieldId, first.fieldId)
  assert.equal(resultBody.data.plan.survey.lanes.length, 5)
  assert.equal(resultBody.data.dispatchPerformed, false)
  assert.equal(resultBody.data.observationPerformed, false)
  assert.equal(resultBody.data.physicalFlightEnabled, false)
  assert.equal(resultBody.worker.sha256, digest)

  if (process.env.FARM_DRONE_WORKER_COLLECTION_DECLARATION) {
    const worker = await resolvePlanningWorker()
    assert(worker, 'The same pinned worker must supply the evidence fixture')
    const { verifyFarmerSurveyEvidence } = await import('./farmer-survey-evidence')
    await verifyFarmerSurveyEvidence(server.url, first, second, worker.path, process.env.FARM_DRONE_WORKER_COLLECTION_DECLARATION, privateDatabase,
      browser && (sample => browser(server.url, first, second, requestFor, sample)))
  }

  const stagingDeadline = AbortSignal.timeout(6_000)
  const attempts = watch(tmpdir(), { signal: stagingDeadline })
  const staging = new Promise<void>((resolve, reject) => {
    stagingDeadline.addEventListener('abort', () => reject(new Error('Private staging did not start')), { once: true })
    attempts.on('error', reject)
    attempts.on('change', (event, filename) => {
      if (event === 'rename' && typeof filename === 'string' && filename.startsWith('open-farming-drone-'))
        resolve()
    })
  })
  const fieldWriter = new Database(privateDatabase)
  const delayed = post(input)
  try {
    await staging
    fieldWriter.run('UPDATE fields SET name = ? WHERE id = ?', ['Changed while planning', first.fieldId])
    assert.equal((await delayed).status, 404, 'A changed revision cannot receive a delayed result')
  }
  finally {
    fieldWriter.close()
    attempts.close()
    await delayed
  }

  await db.updateTable('fields').set({ status: 'archived' }).where('id', '=', first.fieldId).execute()
  assert.equal((await post(input)).status, 404)
  await db.updateTable('fields').set({ status: 'active' }).where('id', '=', first.fieldId).execute()
  await db.updateTable('farms').set({ user_id: second.user }).where('id', '=', first.farmId).execute()
  assert.equal((await post(input)).status, 404)
  assert.equal((await post(input, second.token)).status, 200)
  console.log(JSON.stringify({ oracle: 'native-farmer-planning-preview', actualWorker: true, cookieAuthorization: true, nativeCsrf: true, archivedFieldDenied: true, scopeReassignment: true, delayedRevisionDenied: true, workerDigestPinned: true }))
  await log.flush()
}
finally {
  await server.stop(true)
}
