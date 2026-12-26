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
import { managedCapabilities, offeredCount, requiresVisit } from '../../app/Support/capabilities'
import { features } from '../../app/Support/content/features'
import { isoToWallDay } from '../../app/Support/local-time'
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
// Counted from the day it is on the farm, which after midnight there is one ahead of UTC.
const expectedDue = new Date(isoToWallDay(cancelledAt.toISOString()))
expectedDue.setUTCDate(expectedDue.getUTCDate() + 14)
const managed = (await managedCapabilities(farmId)).flatMap(group => group.capabilities)
const holdingWide = managed.find(c => c.slug === gated && c.fieldIds.length === 0)
const cancelledField = holdingWide?.dueByField.find(f => f.name === 'Scope field 3')
assert(cancelledField, 'the holding-wide scope schedules the field without an override')
assert.equal(cancelledField.due, expectedDue.toISOString().slice(0, 10), 'the cancellation defers the next flight one cadence')

// 7. Switching an approved scope off keeps its row, cadence, schedule and approval.
async function holdingRow(slug: string) {
  const row = await FarmCapability.where('farm_id', farmId).where('feature_slug', slug).whereNull('field_id').first() as any
  assert(row?.id, `${slug} has a holding-wide row`)
  return row
}
const lastScheduled = '2026-12-01T06:00:00.000Z'
await db.updateTable('farm_capabilities').set({ last_scheduled_at: lastScheduled, cadence_days: 21 }).where('id', '=', Number((await holdingRow(gated)).id)).execute()
const holdingOff = await post('/api/dashboard/capability', { farm_id: farmId, slug: gated, intent: 'disable', field_id: 'all' })
assert.match(String(holdingOff.headers.get('Location')), /ok=off/)
const switchedOff = await holdingRow(gated)
assert.equal(switchedOff.status, 'disabled', 'switching off keeps the row')
assert.equal(Number(switchedOff.cadence_days), 21, 'switching off keeps the cadence')
assert.equal(switchedOff.last_scheduled_at, lastScheduled, 'switching off keeps the last scheduled flight')
assert.match(String(switchedOff.approved_at), /^\d{4}-\d{2}-\d{2}T/, 'switching off an approved scope records its approval')
const offListing = (await managedCapabilities(farmId)).flatMap(group => group.capabilities).find(c => c.slug === gated && c.fieldIds.length === 0)
assert.equal(offListing?.status, 'off', 'a switched-off scope is listed as off')
assert.equal(offListing?.cadenceDays, 21, 'and offers its remembered cadence')
const holdingBack = await post('/api/dashboard/capability', { farm_id: farmId, slug: gated, intent: 'enable', field_id: 'all' })
assert.match(String(holdingBack.headers.get('Location')), /ok=active/, 'an approved scope switched back on flies again without another visit')
const resumed = await holdingRow(gated)
assert.equal(Number(resumed.cadence_days), 21, 'switching back on without a cadence keeps it')
assert.equal(resumed.last_scheduled_at, lastScheduled, 'switching back on resumes the schedule rather than starting it over')

// 8. A switched-off field override hands its field back to the holding scope, from either client.
const fieldOff = await post('/api/native/capabilities', { farm_id: farmId, slug: gated, intent: 'disable', field_id: fields[0]! })
assert.equal(fieldOff.status, 200)
assert.equal((await fieldOff.json() as { status: string }).status, 'off')
assert.equal((await scope(gated, fields[0]!)).status, 'disabled', 'the field override row is kept')
const afterFieldOff = (await managedCapabilities(farmId)).flatMap(group => group.capabilities).filter(c => c.slug === gated)
assert(!afterFieldOff.some(c => c.fieldIds.includes(fields[0]!)), 'a switched-off field override is not listed')
assert(afterFieldOff.find(c => c.fieldIds.length === 0)?.dueByField.some(f => f.name === 'Scope field 1'), 'its field is scheduled by the holding scope again')
const fieldBack = await post('/api/dashboard/capability', { farm_id: farmId, slug: gated, intent: 'enable', field_id: fields[0]! })
assert.match(String(fieldBack.headers.get('Location')), /ok=active/)
assert.deepEqual(await scope(gated, fields[0]!), { status: 'active', cadence: 7 }, 'the field override comes back with its own cadence')

// 9. Withdrawing a request that was never approved leaves it unapproved.
const withdrawn = await post('/api/dashboard/capability', { farm_id: farmId, slug: pending, intent: 'disable', field_id: 'all' })
assert.match(String(withdrawn.headers.get('Location')), /ok=off/)
const withdrawnRow = await holdingRow(pending)
assert.equal(withdrawnRow.status, 'disabled')
assert.equal(withdrawnRow.approved_at ?? null, null, 'no approval is invented for a request')
const reRequested = await post('/api/dashboard/capability', { farm_id: farmId, slug: pending, intent: 'enable', field_id: 'all' })
assert.match(String(reRequested.headers.get('Location')), /ok=requested/, 'it goes back to waiting for its visit')

// 10. The console offers the whole catalog, scoped, switched off or never touched.
const listing = await managedCapabilities(farmId)
const listedSlugs = new Set(listing.flatMap(group => group.capabilities).map(c => c.slug))
assert.deepEqual([...listedSlugs].sort(), features.map(f => f.slug).sort(), 'every marketed capability is listed')
assert.equal(offeredCount(listing), features.length, 'the console counts the catalog the site sells')

console.log(JSON.stringify({ oracle: 'capability-scopes', wholeCatalogListed: true, cancellationDefers: true, archivedFieldRefused: true, webOverrideActive: true, nativeOverrideActive: true, unapprovedStaysRequested: true, pauseKeepsCadence: true, switchingOffKeepsTheScope: true }))
await log.flush()
