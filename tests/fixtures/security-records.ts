import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { eraseHoldingKv } from '../../app/Support/account-erasure/holding-kv'
import { registerHoldingWebhook } from '../../app/Support/integrations/webhooks'
import { getAlertRoutingRule, saveAlertRoutingRule } from '../../app/Support/notifications/alert-routing'
import { waitingDeliveries } from '../../app/Support/notifications/outbox'
import { recentHoldingEvents } from '../../app/Support/realtime/stream-hub'
import { fuseSecurityTriggers } from '../../app/Support/security/fusion'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { ingestSecurityTriggers, purgeExpiredIncidents, respondToIncident, securityOverviewFor, setIncidentLegalHold, setSecurityMode, updateSecurityPermit } from '../../app/Support/security/incidents'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { opsKvList, opsKvSet } from '../../app/Support/sqlite-kv'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/** What the security console stores: permits, response logs, legal holds, and what a purge leaves behind. */
const user = await db.insertInto('users').values({ name: 'Records farmer', email: 'records@farm.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
const farm = await db.insertInto('farms').values({ user_id: user!.id, name: 'Records farm', slug: 'records-farm' }).returningAll().executeTakeFirst()
const farmId = Number(farm!.id)
const userId = Number(user!.id)
const login = await Auth.loginUsingId(userId)
async function post(path: string, body: Record<string, unknown>, html = false): Promise<{ status: number, body: any, location: string }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': html ? 'application/x-www-form-urlencoded' : 'application/json', 'Accept': html ? 'text/html' : 'application/json', 'Origin': 'http://localhost', 'Cookie': `${authCookieName()}=${login!.token}` },
    body: html ? new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)])).toString() : JSON.stringify(body),
  })) as Response
  return { status: response.status, body: await response.clone().json().catch(() => null), location: response.headers.get('Location') ?? '' }
}
async function until(what: string, ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i++)
    await Bun.sleep(25)
  assert(ready(), `timed out waiting for ${what}`)
}
const permit = async () => await db.selectFrom('security_permits').selectAll().where('farm_id', '=', farmId).executeTakeFirst() as any

// 1. The permit form keeps what it does not change, honours a no, and never blanks the control room.
const first = new Date('2026-05-01T08:00:00Z')
await db.insertInto('security_permits').values({ farm_id: farmId, control_room_webhook_url: 'https://nsl.invalid/alarm', control_room_provider: 'NSL Nord', auto_escalate_seconds: 120 } as any).execute()
assert((await updateSecurityPermit(farmId, { gdprSignageVerified: true, dpiaCompleted: true, soraPermitRef: 'SORA-1' }, first)).ok)
assert((await updateSecurityPermit(farmId, { gdprSignageVerified: true, dpiaCompleted: true, controlRoomWebhookUrl: '' }, new Date('2026-06-01T08:00:00Z'))).ok)
let saved = await permit()
assert.deepEqual([saved.gdpr_signage_verified_at, saved.dpia_completed_at], [first.toISOString(), first.toISOString()], 'saving again does not renew a verification date')
assert.deepEqual([saved.control_room_webhook_url, saved.control_room_provider, saved.sora_permit_ref, Number(saved.auto_escalate_seconds)], ['https://nsl.invalid/alarm', 'NSL Nord', 'SORA-1', 120])
const partial = await post('/api/security/permits', { farm_id: farmId, gdpr_signage_verified: 'false' })
assert.equal(partial.status, 200, JSON.stringify(partial.body))
saved = await permit()
assert.equal(saved.gdpr_signage_verified_at, null, 'a no clears the date')
assert.equal(saved.dpia_completed_at, first.toISOString(), 'a field left out keeps its value')
assert.deepEqual([saved.control_room_webhook_url, saved.sora_permit_ref], ['https://nsl.invalid/alarm', 'SORA-1'])
for (const seconds of [15, 29, 601, 45.5, 'soon', ''])
  assert.equal((await post('/api/security/permits', { farm_id: farmId, auto_escalate_seconds: seconds })).status, 422, `${seconds} seconds is refused, not rounded into range`)
assert.equal((await post('/api/security/permits', { farm_id: farmId, auto_escalate_seconds: 30 })).status, 200)
assert.equal(Number((await permit()).auto_escalate_seconds), 30)
assert.equal((await post('/api/security/permits', { farm_id: farmId, control_room_remove: 'true', control_room_webhook_url: '' })).status, 200)
assert.equal((await permit()).control_room_webhook_url, '')

// A permit that could not be written is a failure, not a save.
const raw = new Database(privateDatabase)
const other = await db.insertInto('farms').values({ user_id: userId, name: 'Second farm', slug: 'second-farm' }).returningAll().executeTakeFirst()
raw.exec(`CREATE TRIGGER fail_permit BEFORE INSERT ON security_permits BEGIN SELECT RAISE(ABORT, 'disk trouble'); END`)
await assert.rejects(updateSecurityPermit(Number(other!.id), { soraPermitRef: 'SORA-2' }), /disk trouble/)
raw.exec('DROP TRIGGER fail_permit')

// 2. Alert routing: the deputy has to be an email address, a field left out is kept, and the change is on record.
const phone = await post('/api/integrations/alert-routing', { farm_id: farmId, deputy_email: '+49 170 1234567' })
assert.equal(phone.status, 422)
assert.match(phone.body.message, /email address/)
assert.equal((await post('/api/integrations/alert-routing', { farm_id: farmId, deputy_email: 'x' }, true)).location.includes('e=deputy'), true)
assert.equal((await post('/api/integrations/alert-routing', { farm_id: farmId, deputy_email: 'Deputy@Farm.test', deputy_phone: '+49 170 1234567', escalate_minutes: 12, locale: 'de' })).status, 200)
assert.equal((await post('/api/integrations/alert-routing', { farm_id: farmId, quiet_start: '21:30' })).status, 200)
assert.deepEqual(getAlertRoutingRule(farmId), { farmId, quietHoursStart: '21:30', quietHoursEnd: '06:00', deputyEmail: 'deputy@farm.test', deputyPhone: '+49 170 1234567', escalateAfterMinutes: 12, locale: 'de' })
for (const bad of [{ escalate_minutes: 0 }, { escalate_minutes: 61 }, { quiet_end: '25:00' }, { locale: 'fr' }])
  assert.equal((await post('/api/integrations/alert-routing', { farm_id: farmId, ...bad })).status, 422)
const routingAudit = listHoldingAudit(farmId, 10).filter(entry => entry.action === 'alert_routing.updated')
assert.deepEqual(routingAudit.map(entry => entry.actor), ['records@farm.test', 'records@farm.test'])
assert(!JSON.stringify(routingAudit).includes('1234567'), 'the log does not repeat the deputy\'s details')
assert.equal((await post('/api/integrations/alert-routing', { farm_id: farmId, op: 'control_room_secret' })).body.code, 'step_up_required', 'the signing secret is shown to whoever just proved who they are')
noteCredentialCheck(String(login!.token), userId)
const secret = await post('/api/integrations/alert-routing', { farm_id: farmId, op: 'control_room_secret' })
assert.match(secret.body.secret, /^whsec_/)
saveAlertRoutingRule({ ...getAlertRoutingRule(farmId), deputyEmail: '' })

// 3. The webhook routes: a test that is not accepted says so, a paused one resumes, an unknown one is not found.
const hook = registerHoldingWebhook({ farmId, label: 'Receiver', url: 'https://receiver.invalid/hook', events: ['incident.created'] })
assert(hook.ok)
const action = `/api/integrations/webhooks/${hook.subscription.id}/action`
const tested = await post(action, { farm_id: farmId, op: 'ping', live: 1 })
assert.deepEqual([tested.status, tested.body.ok, tested.body.sent], [502, false, true])
assert.match((await post(action, { farm_id: farmId, op: 'ping', live: 1 }, true)).location, /e=webhook_test/)
assert.deepEqual((await post(action, { farm_id: farmId, op: 'resume' })).body, { ok: true })
assert.equal((await post('/api/integrations/webhooks/wh_unknown/action', { farm_id: farmId, op: 'ping', live: 1 })).status, 404)
assert.equal((await post('/api/integrations/webhooks/wh_unknown/action', { farm_id: farmId, op: 'resume' })).status, 404)

// 4. A legal hold and responses that land together all stay in the log.
await setSecurityMode(farmId, 'night_armed')
const raise = async (at: Date) => {
  const raised = await ingestSecurityTriggers(farmId, { signals: [{ sensorName: 'Lane camera', kind: 'fire_thermal', zoneLabel: 'Lane', subject: 'fire', confidence: 0.95 }] }, at)
  assert(raised.ok)
  return Number(raised.incident.id)
}
const row = async (id: number) => await db.selectFrom('security_incidents').selectAll().where('id', '=', id).executeTakeFirst() as any
const together = await raise(new Date())
const results = await Promise.all([
  setIncidentLegalHold([farmId], together, true, 'POL-2026-77', userId),
  respondToIncident([farmId], together, 'floodlights', userId, { note: 'Lights on' }),
  respondToIncident([farmId], together, 'acknowledge', userId),
])
assert(results.every(result => result.ok))
const actions = (JSON.parse((await row(together)).response_log) as Array<{ action: string }>).map(entry => entry.action)
for (const expected of ['legal_hold_locked', 'floodlights', 'acknowledge'])
  assert(actions.includes(expected), `${expected} is still in the log`)
assert(Boolean((await row(together)).legal_hold))

// 5. The hour is the holding's own. In July 20:30 in UTC is 22:30 in Berlin,
// inside the hours in which nothing loud may be used, and 18:30 is 20:30, when
// a flight needs the night permit.
const boar = { signals: [{ sensorName: 'Lane camera', kind: 'thermal_camera' as const, zoneLabel: 'Lane', subject: 'wild_boar', confidence: 0.95 }] }
const cues = async (at: string, localHour?: number) => {
  const raised = await ingestSecurityTriggers(farmId, { ...boar, ...(localHour === undefined ? {} : { weather: { localHour } }) }, new Date(at))
  assert(raised.ok)
  return raised.deterrence
}
assert.deepEqual(await cues('2026-07-01T20:30:00Z'), await cues('2026-07-01T20:30:00Z', 22))
assert.notDeepEqual(await cues('2026-07-01T20:30:00Z', 22), await cues('2026-07-01T20:30:00Z', 20), 'the hour decides which cues are allowed')
// So is the month: 22:30 UTC on 31 March is already April there, when this breeding season begins.
const breeding = JSON.stringify([{ species: 'wild_boar', strictlyProtected: false, breedingSeasonStartMonth: 4, breedingSeasonEndMonth: 6 }])
await db.updateTable('security_permits').set({ protected_species_rules: breeding } as any).where('farm_id', '=', farmId).execute()
assert.match(String((await cues('2027-03-31T22:30:00Z', 14))?.blockedReason), /Breeding-season/)
assert.equal((await cues('2027-03-31T21:30:00Z', 14))?.blockedReason, undefined)
await db.updateTable('security_permits').set({ protected_species_rules: '[]' } as any).where('farm_id', '=', farmId).execute()
const compliance = { soraPermitValid: false, nightStrobeVerified: false, gdprSignageVerified: true, privacyMaskDigestValid: true }
const platform = (weather?: { localHour: number }) => fuseSecurityTriggers({ ...boar, mode: 'night_armed', compliance, weather, now: new Date('2026-07-01T18:30:00Z') }).verificationPlatform
assert.equal(platform(), platform({ localHour: 20 }))
assert.notEqual(platform({ localHour: 20 }), platform({ localHour: 18 }), 'and whether a drone may fly')

// 6. A purge sends and keeps nothing of what it deletes.
const old = new Date(Date.now() - 100 * 3_600_000)
const expired = await raise(old)
assert((await respondToIncident([farmId], expired, 'acknowledge', userId, { note: 'Karl Meier, blue van', feedbackLabel: 'Karl again' }, old)).ok)
await until('the incident on the stream', () => recentHoldingEvents(farmId).some(event => Number(event.data.id) === expired))
await until('its webhook delivery to wait for a retry', () => waitingDeliveries(farmId).some(item => Number(item.payload.id) === expired && !item.lease))
await db.updateTable('security_incidents').set({ retention_expires_at: new Date(Date.now() - 1000).toISOString() }).where('id', '=', expired).execute()
const purged = await purgeExpiredIncidents()
assert(purged.purged >= 1)
await until('the purge on the stream', () => recentHoldingEvents(farmId).some(event => Number(event.data.id) === expired && Boolean(event.data.purged_at)))
const left = recentHoldingEvents(farmId).filter(event => Number(event.data.id) === expired)
assert.deepEqual(left.map(event => event.event), ['incident.updated'])
assert.deepEqual(Object.keys(left[0]!.data).filter(key => left[0]!.data[key] !== undefined).sort(), ['farm_id', 'id', 'purged_at', 'threat_kind', 'updated_at'])
assert(!waitingDeliveries(farmId).some(item => Number(item.payload.id ?? item.payload.incidentId) === expired), 'nothing about it is still on its way')
const purgedRow = await row(expired)
assert(!/Karl|blue van/.test(JSON.stringify(purgedRow)), 'no note survives')
assert.deepEqual(Object.keys((JSON.parse(purgedRow.response_log) as object[]).at(-1)!), ['at', 'actor', 'action'])
assert((await securityOverviewFor(farmId)).incidents.some(item => item.id === expired && item.purgedAt))

// Incidents purged before that lose their notes in the migration; live ones keep theirs.
raw.query('UPDATE security_incidents SET response_log = ?, feedback_label = ? WHERE id = ?').run(JSON.stringify([{ at: 'x', actor: 'user:1', action: 'dismiss', note: 'Karl Meier' }, { at: 'y', actor: 'user:2', action: 'resolve', caseRef: 'POL-9' }]), 'Karl again', expired)
const live = (await row(together)).response_log
raw.exec(readFileSync('database/migrations/0000000225-strip-notes-from-purged-incident-logs.sql', 'utf8'))
assert.deepEqual(JSON.parse((await row(expired)).response_log), [{ at: 'x', actor: 'user:1', action: 'dismiss' }, { at: 'y', actor: 'user:2', action: 'resolve' }])
assert.equal((await row(expired)).feedback_label, '')
assert.equal((await row(together)).response_log, live)
raw.query('UPDATE security_incidents SET response_log = \'not json\' WHERE id = ?').run(expired)
raw.exec(readFileSync('database/migrations/0000000225-strip-notes-from-purged-incident-logs.sql', 'utf8'))
assert.equal((await row(expired)).response_log, '[]')
raw.close()

// 7. Deleting the holding deletes its alerts with it.
assert(waitingDeliveries(farmId).length > 0)
opsKvSet('alerts:streamed', `${farmId}:herd_move.overdue:1`, true, 60)
eraseHoldingKv([farmId], userId, 'records@farm.test', true)
for (const namespace of ['alerts:outbox', 'alerts:outcomes', 'alerts:escalations', 'alerts:streamed'])
  assert.deepEqual(opsKvList(namespace).filter(item => item.key.startsWith(`${farmId}:`)), [], `${namespace} is emptied`)

console.log(JSON.stringify({ oracle: 'security-records' }))
