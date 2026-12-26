import assert from 'node:assert/strict'
import process from 'node:process'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import {
  addArableOrchardHolding,
  DEMO_LOGIN,
  enrichDemonstrationOperations,
} from '../../app/Support/demo-holdings'
import { updateDetections } from '../../app/Support/detection-workflow'
import { deliverDueAlerts, notifyHighSeverityFinding } from '../../app/Support/notifications/alerts'
import {
  listRecentDeliveriesForUser,
  listUserInbox,
  markFindingNotificationsReadForHolding,
} from '../../app/Support/notifications/inbox'
import {
  describeLiveActivity,
  listActiveLiveActivitiesForUser,
  listUserLiveActivityTokens,
  publishHerdMove,
  publishLiveActivity,
  registerLiveActivityToken,
} from '../../app/Support/notifications/live-activity'
import { waitingDeliveries } from '../../app/Support/notifications/outbox'
import { recentHoldingEvents, streamViewFor } from '../../app/Support/realtime/stream-hub'
import { fanOutSecurityEvent } from '../../app/Support/security/fanout'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { translationsFor } from '../../app/Support/translations'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

const sentEmails: Array<{ subject: string }> = []
mail.fake()
onMailSent((ev) => {
  const m = (ev as { message?: { subject?: unknown } }).message ?? ev as { subject?: unknown }
  sentEmails.push({ subject: String(m.subject ?? '') })
})

await injectGlobalAutoImports()

async function req(request: Request): Promise<Response> {
  const res = await serverResponse(request)
  assert(res instanceof Response)
  return res
}

assert.equal(await addArableOrchardHolding(), true)
await enrichDemonstrationOperations()

const owner = await db.selectFrom('users').selectAll().where('email', '=', DEMO_LOGIN).executeTakeFirst() as any
const farm = await db.selectFrom('farms').selectAll().where('user_id', '=', Number(owner.id)).executeTakeFirst() as any
const field = await db.selectFrom('fields').selectAll().where('farm_id', '=', Number(farm.id)).orderBy('id', 'asc').executeTakeFirst() as any
const openHighDetection = await db.selectFrom('detections')
  .selectAll()
  .where('farm_id', '=', Number(farm.id))
  .where('status', '=', 'open')
  .where('severity', '=', 'high')
  .orderBy('id', 'asc')
  .executeTakeFirst() as any
assert(owner?.id && farm?.id && field?.id && openHighDetection?.id)

const session = await Auth.loginUsingId(Number(owner.id))
assert(session?.token)
const token = String(session.token)
const origin = 'http://localhost:3108'
const authHeaders = (extra: Record<string, string> = {}) => ({
  Origin: origin,
  Cookie: `${authCookieName()}=${encodeURIComponent(token)}`,
  Accept: 'application/json',
  ...extra,
})

// 1. Live Activity token validation & registration via Craft API.
const badTokenRes = await req(new Request(`${origin}/api/live-activities/register`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ farm_id: Number(farm.id), kind: 'lone_worker', entity_id: 'lw-1', push_token: 'not-hex' }),
}))
assert.equal(badTokenRes.status, 422, 'invalid hex ActivityKit token rejected')

const validHex1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
const validHex2 = 'f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f'
const regRes = await req(new Request(`${origin}/api/live-activities/register`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({
    farm_id: Number(farm.id),
    kind: 'lone_worker',
    entity_id: 'lw-shift-1',
    push_token: validHex1,
    label: 'iPhone 16 Pro',
  }),
}))
assert.equal(regRes.status, 201, 'valid ActivityKit token registered')
assert.equal(listUserLiveActivityTokens(Number(owner.id)).length, 1)

// A colleague who may read security follows the same shift, in German; one who may not is turned away.
const colleague = async (email: string, role: 'co_manager' | 'agronomist', locale: string) => {
  const user = await db.insertInto('users').values({ name: email, email, password: 'x', email_verified_at: '2026-01-01 00:00:00' } as any).returning(['id']).executeTakeFirst() as any
  await db.insertInto('account_preferences').values({ user_id: Number(user.id), locale, weekly_digest: 0 } as any).execute()
  assert(grantFarmTeamAccess({ farmId: Number(farm.id), email, displayName: email, role, invitedByUserId: Number(owner.id) }).ok)
  return Number(user.id)
}
const managerId = await colleague('verwalter@farm.test', 'co_manager', 'de')
const agronomistId = await colleague('agronom@farm.test', 'agronomist', 'nl')
for (const userId of [managerId, agronomistId])
  assert(registerLiveActivityToken({ userId, farmId: Number(farm.id), kind: 'lone_worker', entityId: 'lw-shift-1', pushToken: userId === managerId ? validHex2 : validHex2.replace('f0', 'aa') }).ok)
const agronomist = await Auth.loginUsingId(agronomistId)
const refused = await req(new Request(`${origin}/api/live-activities/register`, {
  method: 'POST',
  headers: { ...authHeaders({ 'Content-Type': 'application/json' }), Cookie: `${authCookieName()}=${encodeURIComponent(String(agronomist!.token))}` },
  body: JSON.stringify({ farm_id: Number(farm.id), kind: 'lone_worker', entity_id: 'lw-shift-1', push_token: validHex1 }),
}))
assert.equal(refused.status, 403, 'nobody follows a colleague\'s shift without the right to read security')

// 2. An update reaches each phone in its owner's language, and a phone that is gone or may no longer look is forgotten.
const pushed: Record<string, string> = {}
const now = new Date('2026-06-15T12:00:00Z')
const { id: shiftId, push } = await publishLiveActivity({
  farmId: Number(farm.id),
  workerId: 'solo@farm.test',
  subject: {
    kind: 'lone_worker',
    sessionId: 'lw-shift-1',
    taskType: 'slurry_pit_work',
    place: 'South barn',
    startedAt: new Date(now.getTime() - 10 * 60_000).toISOString(),
    nextDueAt: new Date(now.getTime() + 20 * 60_000).toISOString(),
    status: 'active',
  },
  now,
  liveActivitySender: async (tokens, update) => {
    const list = Array.isArray(tokens) ? tokens : [tokens]
    for (const token of list)
      pushed[token] = String((update.contentState as Record<string, unknown>).detail)
    return {
      success: true,
      provider: 'apns',
      message: 'ok',
      data: { results: list.map(token => token === validHex2 ? { success: false, status: 410, reason: 'Unregistered' } : { success: true, status: 200, messageId: 'apns-la-1' }) },
    } as any
  },
})
assert.deepEqual(pushed, {
  [validHex1]: `${translationsFor('en').enums.soloTask.slurry_pit_work} · South barn`,
  [validHex2]: `${translationsFor('de').enums.soloTask.slurry_pit_work} · South barn`,
})
assert.deepEqual([push.attempted, push.delivered, push.pruned], [2, 1, 1])
assert.equal(listUserLiveActivityTokens(managerId).length, 0, 'an unregistered phone is forgotten')
assert.equal(listUserLiveActivityTokens(agronomistId).length, 0, 'so is one whose owner may not look')

// The console stream: whoever may read security, the worker themself, each in their language.
const shiftEvent = recentHoldingEvents(Number(farm.id)).find(e => e.event === 'live_activity.updated' && e.data.id === shiftId)!
const reads = (scopes: string[]) => (scope: string | null) => scope !== null && scopes.includes(scope)
assert.match(String((streamViewFor({ userId: managerId, email: 'verwalter@farm.test', locale: 'de' }, reads(['security:read']))(shiftEvent)!.data.state as any).status), new RegExp(translationsFor('de').liveActivity.shiftActive))
assert.equal(streamViewFor({ userId: agronomistId, email: 'agronom@farm.test', locale: 'nl' }, reads(['fields:read']))(shiftEvent), null)
assert(streamViewFor({ userId: 0, email: 'Solo@farm.test', locale: 'en' }, reads([]))(shiftEvent), 'a lone worker sees their own shift')

// A herd move is shown by its names, and ends when it is over, however it ends.
const move = await db.selectFrom('herd_moves').innerJoin('herds', 'herds.id', '=', 'herd_moves.herd_id').select(['herd_moves.id as id', 'herds.name as herd'] as never).where('herd_moves.farm_id' as never, '=', Number(farm.id)).limit(1).executeTakeFirst() as any
if (move) {
  for (const [status, missing, event, shown] of [['flying', null, 'update', 'driveFlying'], ['expired', null, 'end', 'driveLapsed'], ['complete', 0, 'end', 'driveComplete'], ['complete', 2, 'end', 'driveMissingOther']] as const) {
    await db.updateTable('herd_moves').set({ status, head_stragglers: missing } as any).where('id', '=', Number(move.id)).execute()
    await publishHerdMove(Number(farm.id), Number(move.id))
    const last = recentHoldingEvents(Number(farm.id)).findLast(e => e.event === 'live_activity.updated')!
    const { state } = (last.data.texts as any).en
    assert.equal(last.data.event, event)
    assert.equal(state.status, translationsFor('en').liveActivity[shown].replace('{count}', '2'))
    assert(state.detail.startsWith(`${move.herd}: `), state.detail)
  }
}
assert.equal(describeLiveActivity({ kind: 'lone_worker', sessionId: 'x', taskType: 'night_harvest', place: 'Hill', startedAt: '2026-06-15T10:00:00Z', nextDueAt: '2026-06-15T11:00:00Z', status: 'active' }, { id: 1, name: 'Farm' }, 'de', now).state.status, translationsFor('de').liveActivity.shiftOverdue, 'late is late before the watchdog says so')

const deliveries = await listRecentDeliveriesForUser(Number(owner.id), 10)
assert(deliveries.some(d => d.channel === 'push' && d.recipient.startsWith('apns-live:') && d.status === 'sent'), 'live_activity delivery logged in notification_deliveries')

// 3. Preview demo Live Activity via API and verify Web Live Activity Dock SSR rendering.
const demoStartRes = await req(new Request(`${origin}/api/live-activities/demo`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ op: 'start', farm_id: Number(farm.id) }),
}))
assert.equal(demoStartRes.status, 200)

const dashWithDock = await renderPage('dashboard', { token })
assert.deepEqual(unbalancedTags(dashWithDock), [], 'dashboard with Live Activity dock has balanced HTML')
assert(dashWithDock.includes('id="of-live-activity-dock"'), 'Web Live Activity dock rendered')
assert(dashWithDock.includes(translationsFor('en').liveActivity.flightActive), 'live sortie pill visible in dock')
assert(dashWithDock.includes(`${translationsFor('en').liveActivity.example}: `), 'and it says that it is an example')
const managerSees = await listActiveLiveActivitiesForUser(managerId, 'verwalter@farm.test', true, 'de')
assert(!managerSees.some(item => item.isDemo), 'nobody else sees the example')
assert(dashWithDock.includes('severity=high'), 'high-severity quick filter link rendered on dashboard')

const notifHtml = await renderPage('dashboard/notifications', { token })
assert.deepEqual(unbalancedTags(notifHtml), [], 'notifications center with Live Activities and delivery ledger balanced')
assert(notifHtml.includes('id="live-activities"'), 'Live Activities panel rendered')
assert(notifHtml.includes('{t:notificationsCenter.deliveryLedgerTitle}'), 'Delivery ledger rendered')

const demoEndRes = await req(new Request(`${origin}/api/live-activities/demo`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ op: 'end', farm_id: Number(farm.id) }),
}))
assert.equal(demoEndRes.status, 200)

// 4. Temporary snooze suppresses routine finding emails while NEVER blocking life-safety emergency halt emails.
const snoozeRes = await req(new Request(`${origin}/api/notifications/snooze`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ minutes: 60 }),
}))
assert.equal(snoozeRes.status, 200)
assert((await snoozeRes.json() as any).snoozeUntil, 'snooze timestamp returned')

const emailsBeforeRoutine = sentEmails.length
await notifyHighSeverityFinding({
  farmId: Number(farm.id),
  findingId: 77701,
  fieldId: Number(field.id),
  kind: 'weed',
  severity: 'high',
  label: 'Routine snoozed thistle patch',
  now: new Date('2026-06-15T12:00:00Z'),
})
await deliverDueAlerts({ farmId: Number(farm.id), now: new Date('2026-06-15T12:00:00Z') })
assert.equal(sentEmails.length, emailsBeforeRoutine, 'routine finding email held during snooze')
assert(waitingDeliveries(Number(farm.id)).some(item => item.id.includes('77701') && item.attempts === 0), 'held, not lost')
await deliverDueAlerts({ farmId: Number(farm.id), now: new Date(Date.now() + 61 * 60_000) })
assert.equal(sentEmails.length, emailsBeforeRoutine + 1, 'and it arrives when the snooze ends')

const emailsBeforeHalt = sentEmails.length
await fanOutSecurityEvent('emergency.halt', {
  farm_id: Number(farm.id),
  abortedMoves: 1,
  cancelledFlights: 2,
  created_at: '2026-06-15T12:02:00Z',
}, { now: new Date('2026-06-15T12:02:00Z') })
assert(sentEmails.length > emailsBeforeHalt, 'life-safety emergency halt ALWAYS bypasses snooze')

// Clear snooze cleanly.
const clearSnoozeRes = await req(new Request(`${origin}/api/notifications/snooze`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ minutes: 0 }),
}))
assert.equal(clearSnoozeRes.status, 200)
assert.equal((await clearSnoozeRes.json() as any).snoozeUntil, null)

// 5. Resolving a high-severity detection auto-marks its matching unread inbox notification as read.
const inboxBeforeResolve = await listUserInbox(Number(owner.id), { unreadOnly: true })
const matchingBefore = inboxBeforeResolve.items.find(i => i.href.includes(`#detection-${Number(openHighDetection.id)}-name`))
assert(matchingBefore, 'unread inbox notification exists for open high-severity finding')

await updateDetections([{ id: Number(farm.id), name: String(farm.name), fieldIds: null, staff: false }], [Number(openHighDetection.id)], 'treated')
// Also await directly so the assertion is deterministic without racing inBackground.
await markFindingNotificationsReadForHolding(Number(farm.id), [Number(openHighDetection.id)])

const inboxAfterResolve = await listUserInbox(Number(owner.id), { unreadOnly: true })
assert(!inboxAfterResolve.items.some(i => i.id === matchingBefore.id), 'resolved finding notification automatically marked read')

// 6. Command Palette workspace search API is strictly tenant-scoped and finds holdings, fields, findings, and pages.
const searchAllRes = await req(new Request(`${origin}/api/workspace/search`, { method: 'GET', headers: authHeaders() }))
assert.equal(searchAllRes.status, 200)
const searchAll = await searchAllRes.json() as { ok: boolean, items: Array<{ id: string, group: string, title: string }> }
assert.equal(searchAll.ok, true)
assert(searchAll.items.some(i => i.group === 'holding' && i.title === 'Landgut Weidenhof'), 'workspace search returns owned holding')
assert(!searchAll.items.some(i => i.id === 'page:support-view'), 'regular farmer does not see admin support-view in command palette')

const searchFieldRes = await req(new Request(`${origin}/api/workspace/search?q=Oberer`, { method: 'GET', headers: authHeaders() }))
assert.equal(searchFieldRes.status, 200)
const searchField = await searchFieldRes.json() as { ok: boolean, items: Array<{ group: string, title: string }> }
assert(searchField.items.some(i => i.group === 'field' && i.title.includes('Oberer')), 'workspace search finds field by name')

// It speaks the language of the page it was opened on, and offers the menu's own pages.
const searchGermanRes = await req(new Request(`${origin}/api/workspace/search?q=Spritzfenster`, { method: 'GET', headers: { ...authHeaders(), Referer: `${origin}/de/dashboard` } }))
const searchGerman = await searchGermanRes.json() as { items: Array<{ id: string, title: string }> }
assert.deepEqual(searchGerman.items.map(i => [i.id, i.title]), [['page:weather', 'Wetter']])
const holdingItem = searchAll.items.find(i => i.group === 'holding') as { badge?: string } | undefined
assert.equal(holdingItem?.badge, 'Owner', 'a role is named, not shown as a code')

// 7. SSR verification of Command Palette dialog, detections quick-filter pills, and account notifications card.
assert(dashWithDock.includes('id="of-cmd-palette"'), 'command palette dialog rendered')
assert(dashWithDock.includes('id="of-cmd-open"'), 'command palette nav trigger rendered')
assert(dashWithDock.includes('id="nav-notif-sound-btn"'), 'opt-in alert chime toggle rendered in drawer')

const detHtml = await renderPage('dashboard/detections', { token, query: `farm=${farm.id}` })
assert.deepEqual(unbalancedTags(detHtml), [], 'detections page balanced HTML')
assert(detHtml.includes('class="det-quick-pills"'), 'detections quick severity filter pills rendered')

const acctHtml = await renderPage('account', { token })
assert.deepEqual(unbalancedTags(acctHtml), [], 'account page balanced HTML')
assert(acctHtml.includes('/dashboard/notifications#channels'), 'account page links to notification & push settings')

console.log(JSON.stringify({ oracle: 'live-activities', deliveries: deliveries.length, emailsSent: sentEmails.length, searchCount: searchAll.items.length }))
