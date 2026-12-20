import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import Farm from '../../app/Models/Farm'
import FarmCapability from '../../app/Models/FarmCapability'
import Field from '../../app/Models/Field'
import { managedCapabilities, requiresVisit } from '../../app/Support/capabilities'
import Mission from '../../app/Models/Mission'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const gated = 'intruder-detection'
const pending = 'non-lethal-protection'
assert(requiresVisit(gated) && requiresVisit(pending), 'both fixture capabilities need an on-site visit')

const user = await db.insertInto('users').values({ name: 'Scope farmer', email: 'scope-farmer@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const cookie = `${authCookieName()}=${session.token}`
const farm = await Farm.create({ name: 'Scope farm', slug: 'scope-farm', user_id: Number(user.id) })
const farmId = Number(farm.id)
const fields: number[] = []
for (const index of [1, 2, 3]) {
  const field = await Field.create({ farm_id: farmId, name: `Scope field ${index}`, slug: `scope-field-${index}`, crop: 'Grass', hectares: 4, status: 'active' })
  fields.push(Number(field.id))
}
// Ops approved the holding-wide scope after the site visit; the other is still waiting for one.
await FarmCapability.create({ farm_id: farmId, field_id: null, feature_slug: gated, status: 'active', cadence_days: 14 } as any)
await FarmCapability.create({ farm_id: farmId, field_id: null, feature_slug: pending, status: 'requested', cadence_days: 14 } as any)

async function post(path: string, body: Record<string, string | number>): Promise<Response> {
  const json = path.startsWith('/api/native/')
  const headers = new Headers({ Cookie: cookie, Origin: 'http://localhost', Accept: json ? 'application/json' : 'text/html' })
  headers.set('Content-Type', json ? 'application/json' : 'application/x-www-form-urlencoded')
  const payload = json ? JSON.stringify(body) : new URLSearchParams(Object.entries(body).map(([k, v]) => [k, String(v)])).toString()
  const response = await serverResponse(new Request(`http://localhost${path}`, { method: 'POST', headers, body: payload }))
  assert(response instanceof Response)
  return response
}
async function scope(slug: string, fieldId: number) {
  const row = await FarmCapability.where('farm_id', farmId).where('feature_slug', slug).where('field_id', fieldId).first() as any
  assert(row?.id, `${slug} has a row for field ${fieldId}`)
  return { status: String(row.status), cadence: Number(row.cadence_days) }
}

// 1. Giving one field of an approved holding its own cadence keeps it flying.
const web = await post('/api/dashboard/capability', { farm_id: farmId, slug: gated, intent: 'enable', field_id: fields[0]!, cadence_days: 7 })
assert.equal(web.status, 303)
assert.match(String(web.headers.get('Location')), /ok=active/)
assert.deepEqual(await scope(gated, fields[0]!), { status: 'active', cadence: 7 }, 'web field override inherits the holding approval')

// 2. The native app follows the same rule.
const native = await post('/api/native/capabilities', { farm_id: farmId, slug: gated, intent: 'enable', field_id: fields[1]!, cadence_days: 10 })
assert.equal(native.status, 200)
assert.equal((await native.json() as { status: string }).status, 'active')
assert.deepEqual(await scope(gated, fields[1]!), { status: 'active', cadence: 10 }, 'native field override inherits the holding approval')

// 3. A holding still waiting for its visit does not approve its fields either.
const waiting = await post('/api/dashboard/capability', { farm_id: farmId, slug: pending, intent: 'enable', field_id: fields[2]!, cadence_days: 7 })
assert.match(String(waiting.headers.get('Location')), /ok=requested/)
assert.equal((await scope(pending, fields[2]!)).status, 'requested', 'an unapproved holding grants no field approval')

// 4. Pausing from either client, which sends no cadence, keeps the farmer's cadence.
const nativePause = await post('/api/native/capabilities', { farm_id: farmId, slug: gated, intent: 'pause', field_id: fields[1]! })
assert.equal(nativePause.status, 200)
assert.deepEqual(await scope(gated, fields[1]!), { status: 'paused', cadence: 10 }, 'a native pause keeps the cadence')
const nativeResume = await post('/api/native/capabilities', { farm_id: farmId, slug: gated, intent: 'enable', field_id: fields[1]! })
assert.equal(nativeResume.status, 200)
assert.deepEqual(await scope(gated, fields[1]!), { status: 'active', cadence: 10 }, 'a native resume without a cadence keeps it too')
const webPause = await post('/api/dashboard/capability', { farm_id: farmId, slug: gated, intent: 'pause', field_id: fields[0]! })
assert.match(String(webPause.headers.get('Location')), /ok=paused/)
assert.deepEqual(await scope(gated, fields[0]!), { status: 'paused', cadence: 7 }, 'a web pause keeps the cadence')

// 5. An archived field takes no new capability from either client.
const archived = await Field.create({ farm_id: farmId, name: 'Scope field archived', slug: 'scope-field-archived', crop: 'Grass', hectares: 2, status: 'archived' })
const archivedNative = await post('/api/native/capabilities', { farm_id: farmId, slug: gated, intent: 'enable', field_id: Number(archived.id), cadence_days: 7 })
assert.equal(archivedNative.status, 403, 'native refuses an archived field')
const archivedWeb = await post('/api/dashboard/capability', { farm_id: farmId, slug: gated, intent: 'enable', field_id: Number(archived.id), cadence_days: 7 })
assert.match(String(archivedWeb.headers.get('Location')), /e=field/, 'web refuses an archived field')
assert.equal(await FarmCapability.where('field_id', Number(archived.id)).first(), undefined)

// 6. An operator cancellation defers the field one cadence, on the dashboard as in the scheduler.
const cancelledAt = new Date()
await Mission.create({ farm_id: farmId, field_id: fields[2]!, purpose: gated, status: 'cancelled', planned_hectares: 4, hectares_covered: 0, summary: 'Cancelled by the operator' } as any)
await db.updateTable('missions').set({ updated_at: cancelledAt.toISOString() }).where('field_id', '=', fields[2]!).where('status', '=', 'cancelled').execute()
const expectedDue = new Date(cancelledAt)
expectedDue.setUTCDate(expectedDue.getUTCDate() + 14)
const managed = (await managedCapabilities(farmId)).flatMap(group => group.capabilities)
const holdingWide = managed.find(c => c.slug === gated && c.fieldIds.length === 0)
const cancelledField = holdingWide?.dueByField.find(f => f.name === 'Scope field 3')
assert(cancelledField, 'the holding-wide scope schedules the field without an override')
assert.equal(cancelledField.due, expectedDue.toISOString().slice(0, 10), 'the cancellation defers the next flight one cadence')

console.log(JSON.stringify({ oracle: 'capability-scopes', cancellationDefers: true, archivedFieldRefused: true, webOverrideActive: true, nativeOverrideActive: true, unapprovedStaysRequested: true, pauseKeepsCadence: true }))
await log.flush()
