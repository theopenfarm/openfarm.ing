import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { CaptureEmailDriver, mail } from '@stacksjs/email'
import { dispatch } from '@stacksjs/events'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import DeliverAlerts from '../../app/Jobs/DeliverAlerts'
import MonitorLoneWorkerCheckIns from '../../app/Jobs/MonitorLoneWorkerCheckIns'
import { parseFlightResults, recordFlightResults } from '../../app/Support/flight-results'
import { countHerd } from '../../app/Support/herding/herd-counts'
import { controlRoomSigningSecret, listWebhookReceiptsForFarm, listWebhooksForFarm, pauseWebhooksOf, queueWebhookEvent, registerHoldingWebhook, resumeHoldingWebhook, testHoldingWebhook, WEBHOOK_EVENT_TYPES } from '../../app/Support/integrations/webhooks'
import { getAlertRoutingRule, saveAlertRoutingRule } from '../../app/Support/notifications/alert-routing'
import { deliverDueAlerts, onlyTheyHearTheirAlarm } from '../../app/Support/notifications/alerts'
import { runEscalations } from '../../app/Support/notifications/escalation'
import { liveAttentionForUser } from '../../app/Support/notifications/inbox'
import { waitingDeliveries } from '../../app/Support/notifications/outbox'
import { recentHoldingEvents } from '../../app/Support/realtime/stream-hub'
import { NS_PENDING_DURESS, noteDuress, settlePendingDuress } from '../../app/Support/security/duress-escalation'
import { announceForgottenIncidents, fanOutSecurityEvent } from '../../app/Support/security/fanout'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { checkSensorHeartbeats, ingestSecurityTriggers, respondToIncident, securityOverviewFor, securitySummaryFor, setIncidentLegalHold, setSecurityMode } from '../../app/Support/security/incidents'
import { checkInLoneWorkerSession, listLoneWorkerSessions, startLoneWorkerSession } from '../../app/Support/security/lone-worker-safety'
import { seedSecurityBaselineForFarm } from '../../app/Support/security/seed'
import { opsKvGet } from '../../app/Support/sqlite-kv'
import { translationsFor } from '../../app/Support/translations'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/**
 * An event that needs a person reaches one: through the app's own listeners,
 * jobs and mail driver, against a migrated database. The only stand-ins are
 * the mail driver, which captures, and the receivers of webhooks.
 */
const now = new Date()
const later = (minutes: number, from = now) => new Date(from.getTime() + minutes * 60_000)

interface Post { url: string, body: any, raw: string, headers: Headers }
const posts: Post[] = []
const fetchImpl = (async (url: string, init: RequestInit) => {
  posts.push({ url: String(url), raw: String(init.body), body: JSON.parse(String(init.body)), headers: new Headers(init.headers) })
  return new Response('', { status: 200 })
}) as unknown as typeof fetch

const mails = () => CaptureEmailDriver.all().map(message => ({ to: String(message.to), subject: String(message.subject), text: String(message.text), html: String(message.html) }))
async function until(what: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await ready())
      return
    await Bun.sleep(25)
  }
  assert.fail(`timed out waiting for ${what}`)
}
/** Have the mail provider refuse everything while `work` runs. */
async function refusingMail<T>(work: () => Promise<T>): Promise<T> {
  const send = CaptureEmailDriver.prototype.send
  CaptureEmailDriver.prototype.send = async () => ({ success: false, message: 'Mailbox unavailable', provider: 'capture' })
  try {
    return await work()
  }
  finally {
    CaptureEmailDriver.prototype.send = send
  }
}

let holdings = 0
async function holding(routing: { deputyEmail?: string, locale?: 'en' | 'de' | 'nl' } = {}, controlRoom = ''): Promise<{ farmId: number, userId: number, owner: string }> {
  const tag = `alert-${++holdings}`
  const owner = `${tag}@farm.test`
  const user = await db.insertInto('users').values({ name: `Owner ${tag}`, email: owner, password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
  const farm = await db.insertInto('farms').values({ user_id: user!.id, name: `Holding ${tag}`, slug: tag }).returningAll().executeTakeFirst()
  const farmId = Number(farm!.id)
  saveAlertRoutingRule({ ...getAlertRoutingRule(farmId), ...routing })
  if (controlRoom)
    await db.insertInto('security_permits').values({ farm_id: farmId, control_room_webhook_url: controlRoom, auto_escalate_seconds: 90 } as any).execute()
  return { farmId, userId: Number(user!.id), owner }
}
const incident = async (id: number) => await db.selectFrom('security_incidents').selectAll().where('id', '=', id).executeTakeFirst() as any
const logged = async (id: number) => (JSON.parse((await incident(id)).response_log) as Array<{ actor: string, action: string }>).filter(entry => entry.actor === 'system:escalation').map(entry => entry.action)
const fire = (zoneLabel: string) => ({ signals: [{ sensorName: 'Barn thermal', kind: 'fire_thermal' as const, zoneLabel, subject: 'thermal_hotspot', confidence: 0.98 }] })
async function burning(farmId: number, zone: string): Promise<number> {
  const before = CaptureEmailDriver.count()
  const raised = await ingestSecurityTriggers(farmId, fire(zone))
  assert(raised.ok)
  await until('the owner\'s email', () => CaptureEmailDriver.count() > before)
  return Number(raised.incident.id)
}

// 1. A critical incident emails the owner at once, whatever the hour, in the
// language they signed up in, and raising it again sends nothing more.
{
  const { farmId, owner } = await holding()
  await db.insertInto('newsletter_consents').values({ email: owner, locale: 'de', source: 'test', requested_at: now.toISOString(), confirmed_at: now.toISOString() } as any).execute()
  const id = await burning(farmId, 'Nordscheune')
  const [message, ...others] = mails()
  assert(message && others.length === 0, 'one email, to the owner only')
  assert.equal(message.to, owner)
  assert.equal(message.subject, `${translationsFor('de').enums.threatKind.fire_hotspot}: Holding alert-1`)
  assert.match(message.html, /lang="de"/)
  assert.match(message.text, /Nordscheune/)
  assert.match(message.text, new RegExp(`/de/dashboard/security\\?farm=${farmId}`))
  await dispatch('securityincident:created', await incident(id))
  await Bun.sleep(100)
  assert.equal(CaptureEmailDriver.count(), 1, 'the same incident is not emailed twice')
  CaptureEmailDriver.clear()
}

// 2. Unanswered, it goes to the deputy after the holding's delay and to the
// control room 90 seconds after that: each step once, however often it runs.
{
  const { farmId } = await holding({ deputyEmail: 'deputy@farm.test', locale: 'nl' }, 'https://nsl.example.de/alarm')
  const id = await burning(farmId, 'Barn')
  CaptureEmailDriver.clear()
  const step = async (minutes: number) => {
    await runEscalations(later(minutes))
    await deliverDueAlerts({ farmId, now: later(minutes), fetchImpl })
  }
  await step(4)
  assert.equal(CaptureEmailDriver.count(), 0, 'nobody else is told before the delay has passed')
  for (const minutes of [6, 6, 7])
    await step(minutes)
  assert.deepEqual(mails().map(message => message.to), ['deputy@farm.test'], 'the deputy is emailed once')
  assert.match(mails()[0]!.html, /lang="nl"/)
  assert.match(mails()[0]!.text, /Niemand op het bedrijf/)
  assert.equal(posts.length, 0, 'the control room waits for its own delay')
  for (const minutes of [8, 8, 30])
    await step(minutes)
  await until('the escalated event', () => recentHoldingEvents(farmId).some(event => event.event === 'incident.escalated'))
  const calls = posts.filter(post => post.url === 'https://nsl.example.de/alarm')
  assert.equal(calls.length, 1, 'the control room is called once')
  assert.equal(calls[0]!.body.event, 'incident.escalated')
  assert.equal(calls[0]!.body.data.incidentId, id)
  const signature = createHmac('sha256', controlRoomSigningSecret(farmId)).update(`${calls[0]!.headers.get('X-OpenFarming-Timestamp')}.${calls[0]!.raw}`).digest('hex')
  assert.match(String(calls[0]!.headers.get('X-OpenFarming-Signature')), new RegExp(signature), 'signed with the holding\'s control-room secret')
  assert.equal((await incident(id)).status, 'escalated')
  assert.deepEqual(await logged(id), ['deputy_alerted', 'escalated_unanswered'], 'each step is logged once')
  CaptureEmailDriver.clear()
  posts.length = 0
}

// 3. An answer ends it; a legal hold is not an answer.
{
  const { farmId, userId } = await holding({ deputyEmail: 'deputy@farm.test' }, 'https://nsl.example.de/alarm')
  const answered = await burning(farmId, 'Workshop')
  const held = await burning(farmId, 'Diesel store')
  assert((await respondToIncident([farmId], answered, 'acknowledge', userId)).ok)
  assert((await setIncidentLegalHold([farmId], held, true, 'POL-2026-1', userId)).ok)
  CaptureEmailDriver.clear()
  for (const minutes of [6, 60]) {
    await runEscalations(later(minutes))
    await deliverDueAlerts({ farmId, now: later(minutes), fetchImpl })
  }
  assert.deepEqual(await logged(answered), [])
  assert.equal((await incident(answered)).status, 'open')
  assert.deepEqual(await logged(held), ['deputy_alerted', 'escalated_unanswered'])
  assert.equal(CaptureEmailDriver.count(), 1)
  assert.equal(posts.length, 1)
  CaptureEmailDriver.clear()
  posts.length = 0
}

// 4. With nobody outside to tell, an unanswered incident is not marked
// escalated, by the clock or by hand.
{
  const { farmId, userId } = await holding()
  const id = await burning(farmId, 'Barn')
  await runEscalations(later(60))
  assert.equal((await incident(id)).status, 'open')
  const refused = await respondToIncident([farmId], id, 'escalate_control_room', userId)
  assert(!refused.ok && refused.status === 409, 'the control room is not reported called when there is none')
  assert.equal((await incident(id)).status, 'open')
  CaptureEmailDriver.clear()
}

// 4b. A power cut stops ventilation and cooling, so it goes on to the deputy too.
{
  const { farmId } = await holding({ deputyEmail: 'deputy@farm.test' })
  const raised = await ingestSecurityTriggers(farmId, { signals: [{ sensorName: 'Barn UPS', kind: 'ups_power', zoneLabel: 'Barn', subject: 'mains_power_loss', confidence: 0.99 }] })
  assert(raised.ok && raised.incident.threat_kind === 'power_cut')
  await until('the owner\'s email', () => CaptureEmailDriver.count() > 0)
  CaptureEmailDriver.clear()
  await runEscalations(later(6))
  await deliverDueAlerts({ farmId, now: later(6), fetchImpl })
  assert.deepEqual(mails().map(message => message.to), ['deputy@farm.test'])
  CaptureEmailDriver.clear()
}

// 4c. A webhook whose creator left gets nothing more, a delivery already under
// way included, and an accepted post does not set it working again. The owner is told.
{
  const { farmId, userId, owner } = await holding()
  const hook = registerHoldingWebhook({ farmId, label: 'Old adviser', url: 'https://adviser.invalid/hook', events: ['*'], userId })
  assert(hook.ok)
  const hookNow = () => listWebhooksForFarm(farmId)[0]!
  queueWebhookEvent(farmId, 'emergency.halt', { farmId }, { eventKey: 'emergency.halt:left', now })
  assert.equal(pauseWebhooksOf(farmId, userId), 1)
  assert.deepEqual(waitingDeliveries(farmId), [], 'what was on its way is dropped')
  const tried = await testHoldingWebhook(farmId, hook.subscription.id, { live: true, fetchImpl })
  assert(tried.ok && !hookNow().active, 'only somebody who may manage webhooks resumes it')
  CaptureEmailDriver.clear()
  await (DeliverAlerts as unknown as { handle: () => Promise<unknown> }).handle()
  await deliverDueAlerts({ farmId, now: later(24 * 60), fetchImpl })
  await (DeliverAlerts as unknown as { handle: () => Promise<unknown> }).handle()
  const told = mails().filter(message => message.to === owner)
  assert.equal(told.length, 1, 'told once')
  assert.match(told[0]!.text, /Old adviser/)
  CaptureEmailDriver.clear()
  posts.length = 0
}

// 5. A mail outage loses nothing: the email waits and arrives once.
{
  const { farmId, owner } = await holding()
  await refusingMail(async () => {
    await fanOutSecurityEvent('emergency.halt', { farmId, abortedMoves: 2, cancelledFlights: 1 }, { now, fetchImpl })
    await deliverDueAlerts({ now: later(1), fetchImpl })
  })
  assert.equal(CaptureEmailDriver.count(), 0)
  assert.equal(waitingDeliveries(farmId).length, 1, 'the email is still owed')
  assert.equal(waitingDeliveries(farmId)[0]!.attempts, 2)
  await deliverDueAlerts({ now: later(1.5), fetchImpl })
  assert.equal(CaptureEmailDriver.count(), 0, 'the backoff is honoured')
  await deliverDueAlerts({ now: later(3), fetchImpl })
  await deliverDueAlerts({ now: later(300), fetchImpl })
  assert.deepEqual(mails().map(message => message.to), [owner])
  assert.match(mails()[0]!.text, /herd moves 2, flights 1/)
  assert.deepEqual(waitingDeliveries(farmId), [])
  CaptureEmailDriver.clear()
}

// 6. Quiet hours hold back what can wait until morning, and nothing else.
{
  const { farmId } = await holding()
  const night = new Date('2030-07-02T00:00:00Z')
  const morning = new Date('2030-07-02T04:00:00Z')
  await fanOutSecurityEvent('incident.created', { id: 900_001, farm_id: farmId, threat_kind: 'fence_fault', severity: 'high', status: 'open', zone_label: 'East' }, { now: night, fetchImpl })
  await fanOutSecurityEvent('sensor.offline', { farm_id: farmId, sensors: [{ id: 1, name: 'Gate cam', kind: 'thermal_camera' }] }, { now: night, fetchImpl })
  assert.equal(CaptureEmailDriver.count(), 0)
  // A silent barn sensor may mean the barn has no power: that does not wait for the morning.
  await fanOutSecurityEvent('sensor.offline', { farm_id: farmId, sensors: [{ id: 2, name: 'Barn UPS', kind: 'ups_power' }] }, { now: night, fetchImpl })
  assert.match(mails()[0]!.text, /Barn UPS/)
  CaptureEmailDriver.clear()
  await fanOutSecurityEvent('incident.created', { id: 900_002, farm_id: farmId, threat_kind: 'power_cut', severity: 'medium', status: 'open', zone_label: 'Barn' }, { now: night, fetchImpl })
  await fanOutSecurityEvent('herd_move.aborted', { farm_id: farmId, moveId: 900_003, abortReason: 'low battery', startedAt: night.toISOString() }, { now: night, fetchImpl })
  await fanOutSecurityEvent('herd_move.overdue', { farm_id: farmId, moveId: 900_004, startedAt: night.toISOString() }, { now: night, fetchImpl })
  assert.deepEqual(mails().map(message => message.subject.split(' at ')[0]), ['Power cut', 'Herd move aborted', 'No report from a herd drive'])
  await deliverDueAlerts({ now: new Date(morning.getTime() - 1000), fetchImpl })
  assert.equal(CaptureEmailDriver.count(), 3)
  await deliverDueAlerts({ now: morning, fetchImpl })
  assert.deepEqual(mails().slice(3).map(message => message.subject.split(' at ')[0]).sort(), ['Fence fault', 'Sensors offline'])
  // What needs nobody is not emailed: a suppressed or minor incident, a drive called off before it began.
  await fanOutSecurityEvent('incident.created', { id: 900_005, farm_id: farmId, threat_kind: 'intruder', severity: 'high', status: 'suppressed' }, { now: morning, fetchImpl })
  await fanOutSecurityEvent('incident.created', { id: 900_006, farm_id: farmId, threat_kind: 'predator', severity: 'medium', status: 'open' }, { now: morning, fetchImpl })
  await fanOutSecurityEvent('herd_move.aborted', { farm_id: farmId, moveId: 900_007, abortReason: 'stopped_manually', startedAt: null }, { now: morning, fetchImpl })
  assert.equal(CaptureEmailDriver.count(), 5)
  CaptureEmailDriver.clear()
}

// 7. A silent coercion alarm reaches people off site and leaves no trace on it.
{
  const { farmId, userId, owner } = await holding({ deputyEmail: 'deputy@farm.test' }, 'https://nsl.invalid/alarm')
  assert(registerHoldingWebhook({ farmId, label: 'Neighbour', url: 'https://neighbour.invalid/hook', events: ['incident.created'] }).ok)
  const raised = await ingestSecurityTriggers(farmId, { signals: [{ sensorName: 'Keypad', kind: 'dock_tamper', zoneLabel: 'Yard console', subject: 'silent_duress_disarm', confidence: 1 }] })
  assert(raised.ok && raised.incident.threat_kind === 'duress_coercion')
  const id = Number(raised.incident.id)
  assert((await setIncidentLegalHold([farmId], id, true, 'DURESS-1', userId)).ok)
  await until('the deputy\'s email', () => CaptureEmailDriver.count() === 1)
  assert.equal(mails()[0]!.to, 'deputy@farm.test')
  assert(!mails().some(message => message.to === owner), 'the owner\'s mailbox may be watched')
  assert.match(mails()[0]!.text, /Call the police\. Do not call the farm/)
  assert(!mails()[0]!.text.includes('/dashboard'), 'no link to a console that does not show it')
  // Those hosts do not resolve; the next attempts reach a receiver.
  await until('the first attempts', () => waitingDeliveries(farmId).length === 2 && waitingDeliveries(farmId).every(item => item.attempts === 1 && !item.lease))
  await deliverDueAlerts({ farmId, now: later(5), fetchImpl })
  assert.deepEqual(posts.map(post => post.url).sort(), ['https://neighbour.invalid/hook', 'https://nsl.invalid/alarm'])

  assert.deepEqual(recentHoldingEvents(farmId), [], 'nothing on the live stream')
  const overview = await securityOverviewFor(farmId)
  assert.deepEqual([overview.incidents, overview.metrics.openIncidents, overview.metrics.legalHolds], [[], 0, 0], 'nothing on the console')
  assert.equal((await securitySummaryFor(farmId)).openIncidents, 0)
  assert(!JSON.stringify(listHoldingAudit(farmId, 50)).includes(`incident:${id}`), 'nothing in the audit list')
  assert.deepEqual(listWebhookReceiptsForFarm(farmId), [], 'nothing in the delivery ledger')
  assert.equal(listWebhooksForFarm(farmId)[0]!.lastDeliveredAt, null, 'nor in the time the webhook last heard from us')
  assert.equal((await liveAttentionForUser(userId, owner, true)).totalOpenIncidents, 0, 'nor in the count of open incidents')
  CaptureEmailDriver.clear()
  posts.length = 0
}

// 7b. An alarm a restart kept from being told is told by the next run, once.
{
  const { farmId, userId } = await holding({ deputyEmail: 'deputy@farm.test' })
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000)
  const incident = async (threat: string, severity: string, minutesAgo: number, status = 'open') => Number((await db.insertInto('security_incidents').values({
    uuid: crypto.randomUUID(), farm_id: farmId, threat_kind: threat, severity, status, subject: 'someone', confidence: 0.9, summary: 'At the barn', response_log: '[]', created_at: at(minutesAgo).toISOString(), updated_at: at(minutesAgo).toISOString(),
  } as any).returning(['id']).executeTakeFirst())!.id)
  const lost = await incident('intruder', 'high', 5)
  await incident('intruder', 'high', 0)
  await incident('predator', 'low', 5)
  await incident('intruder', 'high', 5, 'resolved')
  await incident('intruder', 'high', 26 * 60)
  assert.deepEqual(await announceForgottenIncidents({ fetchImpl }), { announced: 1, failed: 0 }, 'only the open, serious one nobody heard of')
  assert(recentHoldingEvents(farmId).some(event => Number(event.data?.id) === lost))
  assert.deepEqual(await announceForgottenIncidents({ fetchImpl }), { announced: 0, failed: 0 })

  // A silent coercion alarm is written down before the keypad answers, so it outlives the process.
  const key = noteDuress(farmId, userId, at(5))
  noteDuress(farmId, userId)
  assert.deepEqual(await settlePendingDuress(), { raised: 1, failed: 0 }, 'one the keypad may still be raising is left alone')
  const raised = await db.selectFrom('security_incidents').select(['id', 'legal_hold']).where('farm_id', '=', farmId).where('subject', '=', 'silent_duress_disarm').execute()
  assert.deepEqual(raised.map(row => Number(row.legal_hold)), [1])
  assert.equal(opsKvGet(NS_PENDING_DURESS, key), null)
  await until('the deputy\'s email', () => mails().some(message => /Call the police/.test(message.text)))
  CaptureEmailDriver.clear()
  posts.length = 0
}

// 8. An overdue lone worker is delivered only once something has accepted the alarm.
{
  const { farmId, owner } = await holding({ deputyEmail: 'deputy@farm.test' })
  const started = startLoneWorkerSession({ farmId, workerId: 'solo', taskType: 'forestry_chainsaw', locationLabel: 'North timber', checkInIntervalMinutes: 20, ropsAndPtoChecked: true, nowMs: now.getTime() - 40 * 60_000 })
  assert(started.ok)
  const session = () => listLoneWorkerSessions(farmId)[0]!
  const watch = () => (MonitorLoneWorkerCheckIns as unknown as { handle: () => Promise<{ undelivered: number }> }).handle()
  await refusingMail(async () => assert.equal((await watch()).undelivered, 1))
  assert.equal(session().escalationDeliveredAt, null, 'a refused email is not a delivery')
  await deliverDueAlerts({ now: later(1), fetchImpl })
  assert.equal((await watch()).undelivered, 0)
  assert(session().escalationDeliveredAt)
  await watch()
  assert.deepEqual(mails().map(message => message.to), [owner], 'one email, however often the watchdog runs')
  assert.match(mails()[0]!.text, /North timber/)
  // A check-in stops the escalation.
  assert(checkInLoneWorkerSession(farmId, session().id, 'solo').ok)
  await runEscalations(later(30))
  await deliverDueAlerts({ now: later(30), fetchImpl })
  assert.equal(CaptureEmailDriver.count(), 1)
  CaptureEmailDriver.clear()
}

// 8b. An owner working alone with nobody else to tell is warned before they start.
{
  const alone = await holding()
  assert.equal(await onlyTheyHearTheirAlarm(alone.farmId, alone.userId), true)
  const covered = await holding({ deputyEmail: 'deputy@farm.test' })
  assert.equal(await onlyTheyHearTheirAlarm(covered.farmId, covered.userId), false)
}

// 9. Every event on offer has a sender, and nothing else is ever sent.
{
  const { farmId, userId } = await holding()
  const hook = registerHoldingWebhook({ farmId, label: 'Everything', url: 'https://all.invalid/hook', events: ['*'] })
  assert(hook.ok)
  const heard = new Set<string>()
  const expecting = async (event: string, send: () => unknown) => {
    resumeHoldingWebhook(farmId, hook.subscription.id)
    await send()
    await until(`${event} from its sender`, () => {
      for (const receipt of listWebhookReceiptsForFarm(farmId))
        heard.add(receipt.event)
      return heard.has(event)
    })
  }
  const raise = async (zone: string) => {
    const raised = await ingestSecurityTriggers(farmId, fire(zone))
    assert(raised.ok)
    return Number(raised.incident.id)
  }
  let first = 0
  let second = 0
  await expecting('incident.created', async () => {
    first = await raise('A')
    second = await raise('B')
  })
  await expecting('incident.updated', () => respondToIncident([farmId], first, 'acknowledge', userId))
  await expecting('incident.escalated', () => respondToIncident([farmId], first, 'escalate_control_room', userId))
  await expecting('incident.resolved', () => respondToIncident([farmId], first, 'resolve', userId))
  await expecting('incident.dismissed', () => respondToIncident([farmId], second, 'dismiss', userId, { feedbackLabel: 'weather' }))
  await setSecurityMode(farmId, 'working_day')
  await expecting('security.mode_changed', () => setSecurityMode(farmId, 'night_armed'))
  await expecting('perimeter.zone_updated', () => setSecurityMode(farmId, 'night_armed', true))
  await expecting('emergency.halt', async () => {
    const login = await Auth.loginUsingId(userId)
    const response = await serverResponse(new Request('http://localhost/api/emergency/halt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Origin': 'http://localhost', 'Cookie': `${authCookieName()}=${login!.token}` },
      body: JSON.stringify({ farm_id: farmId }),
    }))
    assert.equal((response as Response).status, 200)
  })
  const move = { id: 71, farm_id: farmId, herd_id: 3, mission_id: 12, started_at: now.toISOString(), completed_at: now.toISOString() }
  await expecting('flight.completed', () => dispatch('herdmove:updated', { ...move, status: 'complete' } as any))
  // An ordinary survey flight reports back, without any herd.
  await expecting('flight.completed', async () => {
    heard.delete('flight.completed')
    const field = await db.insertInto('fields').values({ farm_id: farmId, name: 'Long acre', slug: 'long-acre', crop: 'wheat', hectares: 5, status: 'active' } as any).returning(['id']).executeTakeFirst()
    const flight = await db.insertInto('missions').values({ farm_id: farmId, field_id: Number(field!.id), purpose: 'field-mapping', status: 'flying' } as any).returning(['id']).executeTakeFirst()
    const results = parseFlightResults({ outcome: 'complete', flown_at: new Date().toISOString(), hectares_covered: 5, duration_minutes: 12, findings: [] })
    const recorded = await recordFlightResults(farmId, Number(flight!.id), results)
    assert(recorded.ok, JSON.stringify(recorded))
    const receipts = () => listWebhookReceiptsForFarm(farmId).filter(receipt => receipt.event === 'flight.completed').length
    await until('the second flight', () => receipts() >= 2)
  })
  await expecting('herd_move.aborted', () => dispatch('herdmove:updated', { ...move, id: 72, status: 'aborted', abort_reason: 'low battery' } as any))
  await expecting('sensor.offline', async () => {
    await seedSecurityBaselineForFarm(farmId)
    const sensor = await db.selectFrom('security_sensors').select(['id']).where('farm_id', '=', farmId).limit(1).executeTakeFirst()
    await db.updateTable('security_sensors').set({ last_heartbeat_at: later(-20).toISOString() }).where('id', '=', Number(sensor!.id)).execute()
    await checkSensorHeartbeats()
  })
  await expecting('lone_worker.overdue', async () => {
    startLoneWorkerSession({ farmId, workerId: 'solo', taskType: 'night_harvest', locationLabel: 'South', ropsAndPtoChecked: true, nowMs: now.getTime() - 60 * 60_000 })
    await (MonitorLoneWorkerCheckIns as unknown as { handle: () => Promise<unknown> }).handle()
  })
  // The herding watchdog raises this one for a drive that never reported back.
  await expecting('herd_move.overdue', () => fanOutSecurityEvent('herd_move.overdue', { farm_id: farmId, moveId: 73, herdId: 3, startedAt: now.toISOString() }))
  await expecting('herd.animals_missing', async () => {
    const herd = await db.insertInto('herds').values({ farm_id: farmId, name: 'Short mob', slug: 'short-mob', species: 'sheep', head_count: 40, expected_head: 40 } as any).returning(['id']).executeTakeFirst()
    assert.deepEqual(await countHerd({ farmId, herdId: Number(herd!.id) }, { head: 37, settled: false, byOwner: false }), { ok: true, head: 37, expected: 40, missing: 3 })
  })
  assert.deepEqual([...heard].sort(), [...WEBHOOK_EVENT_TYPES].sort())
  assert.equal(listWebhooksForFarm(farmId).length, 1)
}

// 10. The minute job runs the whole of it.
{
  CaptureEmailDriver.clear()
  const { farmId, owner } = await holding()
  await refusingMail(() => fanOutSecurityEvent('emergency.halt', { farmId }, { now: later(-10), fetchImpl }))
  await (DeliverAlerts as unknown as { handle: () => Promise<unknown> }).handle()
  assert(mails().some(message => message.to === owner), 'the job sends what an outage held back')
}

console.log(JSON.stringify({ oracle: 'alert-delivery' }))
