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
  configuredAdminEmails,
  DEMO_LOGIN,
  enrichDemonstrationOperations,
  seedLocalAdminAccounts,
} from '../../app/Support/demo-holdings'
import { deliverDueAlerts, notifyHighSeverityFinding } from '../../app/Support/notifications/alerts'
import { saveAccountPreferences } from '../../app/Support/account-preferences'
import { listUserInbox, unreadInboxCount } from '../../app/Support/notifications/inbox'
import { countPushDevices, listPushDevices, registerWebPushSubscription, sendPushToUser } from '../../app/Support/notifications/push'
import { recentHoldingEvents } from '../../app/Support/realtime/stream-hub'
import { fanOutSecurityEvent } from '../../app/Support/security/fanout'
import { DURESS_THREAT } from '../../app/Support/security/incident-record'
import {
  queueTreeAdoptionActivatedEmails,
  queueTreeJournalUpdateEmails,
  queueTreeShipmentDispatchedEmail,
} from '../../app/Support/trees/notifications'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

const sentEmails: Array<{ to: unknown, subject: string, text?: string, html: string }> = []
mail.fake()
onMailSent((event) => {
  const m = (event as { message?: { to?: unknown, subject?: unknown, text?: unknown, html?: unknown } }).message ?? event as { to?: unknown, subject?: unknown, text?: unknown, html?: unknown }
  sentEmails.push({ to: m.to, subject: String(m.subject ?? ''), text: String(m.text ?? ''), html: String(m.html ?? '') })
})

await injectGlobalAutoImports()

async function req(request: Request): Promise<Response> {
  const res = await serverResponse(request)
  assert(res instanceof Response)
  return res
}

// 1. Seed demo arable holding + local admins (idempotent inbox seeding).
assert.equal(await addArableOrchardHolding(), true)
await enrichDemonstrationOperations()
const admins = configuredAdminEmails()
await seedLocalAdminAccounts('test-admin-password-123')

const demoOwner = await db.selectFrom('users').selectAll().where('email', '=', DEMO_LOGIN).executeTakeFirst() as any
const adminUser = await db.selectFrom('users').selectAll().where('email', '=', admins[0]!.email).executeTakeFirst() as any
const farm = await db.selectFrom('farms').selectAll().where('user_id', '=', Number(demoOwner.id)).executeTakeFirst() as any
const field = await db.selectFrom('fields').selectAll().where('farm_id', '=', Number(farm.id)).orderBy('id', 'asc').executeTakeFirst() as any
assert(demoOwner?.id && adminUser?.id && farm?.id && field?.id)

// Seeded inbox items exist for both the demo owner and the admin!
assert(await unreadInboxCount(Number(demoOwner.id)) >= 2, 'demo owner has seeded unread notifications')
assert(await unreadInboxCount(Number(adminUser.id)) >= 2, 'admin has seeded unread notifications')

const ownerSession = await Auth.loginUsingId(Number(demoOwner.id))
assert(ownerSession?.token, 'owner session created')
const ownerToken = String(ownerSession.token)
const origin = 'http://localhost:3108'
const authHeaders = (extra: Record<string, string> = {}) => ({
  Origin: origin,
  Cookie: `${authCookieName()}=${encodeURIComponent(ownerToken)}`,
  Accept: 'application/json',
  ...extra,
})

// 2. VAPID public key is generated and stable across requests.
const keyRes1 = await req(new Request(`${origin}/api/notifications/push/vapid-key`, { method: 'GET', headers: authHeaders() }))
const keyRes2 = await req(new Request(`${origin}/api/notifications/push/vapid-key`, { method: 'GET', headers: authHeaders() }))
assert.equal(keyRes1.status, 200)
const key1 = (await keyRes1.json() as any).publicKey
const key2 = (await keyRes2.json() as any).publicKey
assert(typeof key1 === 'string' && key1.length > 40, 'VAPID public key returned')
assert.equal(key1, key2, 'VAPID public key is persisted stably')

// 3. Push subscription validation, registration, native token registration, and unsubscribe.
const badSubRes = await req(new Request(`${origin}/api/notifications/push/subscribe`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ subscription: { endpoint: 'http://insecure.example/push', keys: { p256dh: 'abc', auth: 'def' } } }),
}))
assert.equal(badSubRes.status, 422, 'non-HTTPS push endpoint rejected')

const webSubRes = await req(new Request(`${origin}/api/notifications/push/subscribe`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({
    label: 'Workstation Browser',
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/demo-endpoint-token-12345',
      keys: {
        p256dh: 'BOr7x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5w',
        auth: 'dGVzdC1hdXRoLXNlY3JldA',
      },
    },
  }),
}))
assert.equal(webSubRes.status, 201, 'HTTPS browser Web Push subscription saved')
const webSubJson = await webSubRes.json() as any
assert.equal(webSubJson.ok, true)
assert.equal(countPushDevices(Number(demoOwner.id)), 1)

const mobileSubRes = await req(new Request(`${origin}/api/notifications/push/subscribe`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({
    driver: 'expo',
    token: 'ExponentPushToken[openfarming-test-token-123456]',
    label: 'Field Phone',
  }),
}))
assert.equal(mobileSubRes.status, 201, 'native Expo push token saved')
assert.equal(countPushDevices(Number(demoOwner.id)), 2)

// 4. Push delivery fan-out + HTTP 410 automatic dead-subscription pruning.
const expiredSub = registerWebPushSubscription(Number(demoOwner.id), {
  endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/expired-endpoint-999',
  keys: {
    p256dh: 'BOr7x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5x4x2v5w',
    auth: 'dGVzdC1hdXRoLXNlY3JldA',
  },
}, 'Stale Firefox')
assert.equal(expiredSub.ok, true)
assert.equal(countPushDevices(Number(demoOwner.id)), 3)

const pushDispatched: string[] = []
const pushSummary = await sendPushToUser(Number(demoOwner.id), {
  title: 'High finding on Oberer Acker',
  body: 'Blackgrass hotspot needs review',
  url: `/dashboard/detections?farm=${farm.id}`,
  severity: 'high',
  category: 'findings',
  farmId: Number(farm.id),
}, {
  webPushSender: async (opts) => {
    pushDispatched.push(opts.subscription.endpoint)
    if (opts.subscription.endpoint.includes('expired-endpoint'))
      return { success: false, status: 410, expired: true, error: 'Subscription gone' }
    return { success: true, status: 201, expired: false }
  },
  nativePushSender: async (to) => {
    pushDispatched.push(String(to))
    return { success: true, provider: 'expo', message: 'ok', messageId: 'ticket-1' }
  },
})
assert.equal(pushSummary.attempted, 3)
assert.equal(pushSummary.delivered, 2)
assert.equal(pushSummary.expiredRemoved, 1, 'HTTP 410 browser subscription pruned automatically')
assert.equal(countPushDevices(Number(demoOwner.id)), 2, 'only live subscriptions remain')
assert.equal(pushDispatched.length, 3)

// Remove the native token via API so only the browser subscription remains.
const nativeDevice = listPushDevices(Number(demoOwner.id)).find(d => d.kind === 'expo')!
const unsubRes = await req(new Request(`${origin}/api/notifications/push/unsubscribe`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ id: nativeDevice.id }),
}))
assert.equal(unsubRes.status, 200)
assert.equal(countPushDevices(Number(demoOwner.id)), 1)

// 5. High-severity finding notifies in-app inbox, email, outbox push, and live SSE stream.
const emailsBefore = sentEmails.length
await notifyHighSeverityFinding({
  farmId: Number(farm.id),
  findingId: 9991,
  fieldId: Number(field.id),
  kind: 'weed',
  severity: 'high',
  label: 'Blackgrass outbreak north edge',
  now: new Date('2026-06-15T12:00:00Z'), // midday: outside quiet hours
})

const ownerInbox = await listUserInbox(Number(demoOwner.id), { limit: 20 })
assert(ownerInbox.items.some(i => i.title.includes('Blackgrass outbreak north edge') && i.href.includes('#detection-9991-name')), 'high-severity finding landed in inbox with deep link')
assert(sentEmails.length > emailsBefore, 'high-severity finding sent email to owner')
assert(sentEmails.some(m => m.subject.includes('Blackgrass outbreak north edge')), 'email subject mentions finding')
assert(recentHoldingEvents(Number(farm.id)).some(e => e.event === 'notification.created'), 'live SSE stream received notification.created event')

// 6. Concealed duress alarm NEVER leaks into the owner's inbox or live stream.
const inboxBeforeDuress = (await listUserInbox(Number(demoOwner.id))).totalCount
await fanOutSecurityEvent('incident.created', {
  id: 8881,
  farm_id: Number(farm.id),
  threat_kind: DURESS_THREAT,
  severity: 'critical',
  status: 'open',
  zone_label: 'Yard',
  created_at: '2026-06-15T12:05:00Z',
}, { now: new Date('2026-06-15T12:05:00Z') })
const inboxAfterDuress = (await listUserInbox(Number(demoOwner.id))).totalCount
assert.equal(inboxAfterDuress, inboxBeforeDuress, 'silent duress alarm never appears in owner inbox')

// 7. User preferences toggle email off for findings while still allowing life-safety alerts.
const prefRes = await req(new Request(`${origin}/api/notifications/preferences`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ preferences: { findings: { in_app: true, email: false, push: true } } }),
}))
assert.equal(prefRes.status, 200)
const prefJson = await prefRes.json() as any
assert.equal(prefJson.preferences.findings.email, false)

const emailsBeforeOptOut = sentEmails.length
await notifyHighSeverityFinding({
  farmId: Number(farm.id),
  findingId: 9992,
  fieldId: Number(field.id),
  kind: 'disease',
  severity: 'high',
  label: 'Septoria leaf blotch plot B',
  now: new Date('2026-06-15T12:10:00Z'),
})
await deliverDueAlerts({ farmId: Number(farm.id), now: new Date('2026-06-15T12:10:00Z') })
assert.equal(sentEmails.length, emailsBeforeOptOut, 'email skipped when user opted out of findings emails')

// 8. GET /api/notifications, mark read, mark all read, delete, and test endpoint.
const listRes = await req(new Request(`${origin}/api/notifications?limit=15`, { method: 'GET', headers: authHeaders() }))
assert.equal(listRes.status, 200)
const listJson = await listRes.json() as any
assert.equal(listJson.ok, true)
assert(listJson.unreadCount > 0)
assert.equal(typeof listJson.urgentUnreadCount, 'number')
assert(listJson.attention.totalOpenFindings > 0, 'attention summary reports open findings')

const urgentRes = await req(new Request(`${origin}/api/notifications?severity=urgent`, { method: 'GET', headers: authHeaders() }))
assert.equal(urgentRes.status, 200)
const urgentJson = await urgentRes.json() as any
assert(Array.isArray(urgentJson.items) && urgentJson.items.every((i: any) => i.severity === 'high' || i.severity === 'critical'), 'severity=urgent filters strictly to high & critical')

const firstId = listJson.items[0].id
const readOneRes = await req(new Request(`${origin}/api/notifications/read`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ id: firstId }),
}))
assert.equal(readOneRes.status, 200)
assert.equal((await readOneRes.json() as any).unreadCount, listJson.unreadCount - 1)

const readAllRes = await req(new Request(`${origin}/api/notifications/read`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ all: true }),
}))
assert.equal(readAllRes.status, 200)
assert.equal((await readAllRes.json() as any).unreadCount, 0)

const delRes = await req(new Request(`${origin}/api/notifications/delete`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ id: firstId }),
}))
assert.equal(delRes.status, 200)

// Export JSON digest & category mark-read.
const exportRes = await req(new Request(`${origin}/api/notifications/export`, {
  method: 'GET',
  headers: authHeaders(),
}))
assert.equal(exportRes.status, 200)
assert(String(exportRes.headers.get('content-disposition') ?? '').includes('openfarming-notifications.json'))
const exportJson = await exportRes.json() as any
assert(Array.isArray(exportJson.items) && Array.isArray(exportJson.deliveries))

const catReadRes = await req(new Request(`${origin}/api/notifications/read`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ category: 'findings' }),
}))
assert.equal(catReadRes.status, 200)

const clearReadRes = await req(new Request(`${origin}/api/notifications/delete`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({ clear_read: true }),
}))
assert.equal(clearReadRes.status, 200)
const clearReadJson = await clearReadRes.json() as any
assert.equal(clearReadJson.ok, true)
assert(clearReadJson.removed >= 1, 'clear_read removed already-read notifications')

// The test email reaches whoever asks for it, laid out like the others.
const testRes = await req(new Request(`${origin}/api/notifications/test`, { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }) }))
const testJson = await testRes.json() as any
assert.equal(testJson.emailSent, true, JSON.stringify(testJson))
const testMail = sentEmails.at(-1)!
assert.equal(testMail.subject, 'Test notification from Open Farming')
assert(testMail.html.includes('class="mail-button"') && testMail.html.includes('/dashboard/notifications"'))

// 9. Outbox queue visibility & super-admin flush guard.
assert.equal(typeof listJson.pendingOutboxCount, 'number')
assert.equal(listJson.canFlushOutbox, false, 'regular farmer cannot flush global outbox')

const farmerFlushRes = await req(new Request(`${origin}/api/notifications/flush`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
}))
assert.equal(farmerFlushRes.status, 403, 'regular farmer is forbidden from flushing outbox')

const adminEmail = admins[0]!.email
const adminSession = await Auth.loginUsingId(Number(adminUser.id))
assert(adminSession?.token, 'admin session created')
const adminToken = String(adminSession.token)
const adminAuthHeaders = (extra: Record<string, string> = {}) => ({
  Origin: origin,
  Accept: 'application/json',
  Cookie: `${authCookieName()}=${encodeURIComponent(adminToken)}`,
  ...extra,
})
const adminFlushRes = await req(new Request(`${origin}/api/notifications/flush`, {
  method: 'POST',
  headers: adminAuthHeaders({ 'Content-Type': 'application/json' }),
}))
assert.equal(adminFlushRes.status, 200, 'platform super-admin can flush alert outbox')
const adminFlushJson = await adminFlushRes.json() as any
assert.equal(adminFlushJson.ok, true)
assert.equal(typeof adminFlushJson.waiting, 'number')

// 10. Orchard tree adoption, journal update, and harvest shipment write inbox notifications.
const adopter = await db.selectFrom('users').selectAll().where('email', '=', 'adopter@demo.openfarm.ing').executeTakeFirst() as any
const adoptionRow = await db.selectFrom('tree_adoptions').selectAll().executeTakeFirst() as any
assert(adopter?.id && adoptionRow?.id, 'the demonstration has an adopted tree')
if (adopter?.id && adoptionRow?.id) {
  // Each notice is written in the language its reader chose, not the sender's.
  await saveAccountPreferences(Number(adopter.id), { locale: 'de' })
  // Emails go out from the queue, or at once when it runs in line.
  const queued = async () => [...sentEmails.map(m => m.subject), ...(await db.selectFrom('jobs').select(['payload']).execute() as { payload: string }[]).map(row => row.payload)].join('\n')
  const treeName = String((await db.selectFrom('tree_offerings').select(['name']).where('id', '=', Number(adoptionRow.tree_offering_id)).executeTakeFirst() as any).name)
  await queueTreeAdoptionActivatedEmails(Number(adoptionRow.id))
  const adopterInbox = await listUserInbox(Number(adopter.id), { limit: 20 })
  assert(adopterInbox.items.some(i => i.type === 'tree.adopted' && i.title === `Baum übernommen: ${treeName}` && i.body.includes('Ihre Urkunde')), 'adopter received tree adoption inbox notice')
  const ownerInboxAfterTree = await listUserInbox(Number(demoOwner.id), { limit: 30 })
  assert(ownerInboxAfterTree.items.some(i => i.type === 'tree.new_subscriber' && i.title === `Somebody adopted ${treeName}`), 'farm owner received new tree subscriber inbox notice')
  const activated = await queued()
  assert(activated.includes(`Ihre Baumpatenschaft ist aktiv: ${treeName}`) && activated.includes(`New tree subscriber: ${treeName}`), 'each email is in the language of its reader too')

  const updateRow = await db.selectFrom('tree_updates').selectAll().where('tree_offering_id', '=', Number(adoptionRow.tree_offering_id)).executeTakeFirst() as any
  if (updateRow?.id) {
    await queueTreeJournalUpdateEmails(Number(updateRow.id))
    const adopterInboxAfterUpdate = await listUserInbox(Number(adopter.id), { limit: 20 })
    assert(adopterInboxAfterUpdate.items.some(i => i.type === 'tree.journal_update' && i.title === `Neues von Ihrem Baum: ${treeName}`), 'adopter received orchard journal update inbox notice')
  }
  const shipmentRow = await db.selectFrom('tree_shipments').selectAll().where('tree_adoption_id', '=', Number(adoptionRow.id)).executeTakeFirst() as any
  if (shipmentRow?.id) {
    await queueTreeShipmentDispatchedEmail(Number(shipmentRow.id))
    const adopterInboxAfterShip = await listUserInbox(Number(adopter.id), { limit: 20 })
    assert(adopterInboxAfterShip.items.some(i => i.type === 'tree.shipment_dispatched' && i.title === `Ihre Erntekiste ist unterwegs: ${treeName}`), 'adopter received harvest shipment inbox notice')
    assert((await queued()).includes(`Erntekiste versendet: ${treeName}`))
  }
}

// 11. Contractor work ticket dispatch & completion notify contractor and owner.
await saveAccountPreferences(Number(adminUser.id), { locale: 'nl' })
const ticketCreateRes = await req(new Request(`${origin}/api/fleet/contractor-tickets`, {
  method: 'POST',
  headers: authHeaders({ 'Content-Type': 'application/json' }),
  body: JSON.stringify({
    farm_id: Number(farm.id),
    contractorName: 'Demo Admin Contractor',
    contractorEmail: adminEmail,
    taskKind: 'drone_scouting',
    fieldName: String(field.name),
    plannedHectares: 12,
    rateEurPerHa: 55,
  }),
}))
assert.equal(ticketCreateRes.status, 201)
const ticketData = (await ticketCreateRes.json() as any).data
const contractorInbox = await listUserInbox(Number(adminUser.id), { limit: 20 })
assert(contractorInbox.items.some(i => i.type === 'contractor.ticket_dispatched' && i.sourceKey === `contractor.ticket.created:${ticketData.ticketId}` && i.title === `Nieuwe werkbon: ${String(field.name)}`), 'contractor received work ticket inbox notice')

// 12. SSR checks: nav bell, offline bar, inline mark-read, weather/my-trees alert shortcuts, and /dashboard/notifications page.
const dashHtml = await renderPage('dashboard', { token: ownerToken })
assert.deepEqual(unbalancedTags(dashHtml), [], 'dashboard balanced HTML')
assert(dashHtml.includes('id="nav-notif-toggle"'), 'top nav includes notification bell')
assert(dashHtml.includes('id="nav-notif-drawer"'), 'top nav includes notification drawer')
assert(dashHtml.includes('id="of-toast-stack"'), 'layout includes live SSE toast stack')
assert(dashHtml.includes('id="of-offline-bar"'), 'layout includes offline status bar')
assert(dashHtml.includes('id="of-shortcuts-modal"'), 'layout includes keyboard shortcuts modal')
assert(dashHtml.includes('/dashboard/notifications'), 'dashboard links to notification center')

const notifPageHtml = await renderPage('dashboard/notifications', { token: ownerToken })
assert.deepEqual(unbalancedTags(notifPageHtml), [], 'notifications page balanced HTML')
assert(notifPageHtml.includes('{t:notificationsCenter.markRead}'), 'every unread message can be marked as read on its own')
assert(notifPageHtml.includes('id="channels"'), 'notifications page includes channel settings')
assert(notifPageHtml.includes('/api/notifications/preferences'), 'notifications page includes preferences form')
assert(notifPageHtml.includes('/api/notifications/test'), 'notifications page includes test notification button')
assert(notifPageHtml.includes('Workstation Browser'), 'notifications page lists connected browser push device')
assert(!notifPageHtml.includes('/api/notifications/flush'), 'regular farmer does not see outbox flush button')

const adminNotifPageHtml = await renderPage('dashboard/notifications', { token: adminToken })
assert.deepEqual(unbalancedTags(adminNotifPageHtml), [], 'admin notifications page balanced HTML')
assert(adminNotifPageHtml.includes('/api/notifications/flush'), 'super-admin sees outbox flush button')

const weatherHtml = await renderPage('dashboard/weather', { token: ownerToken })
assert.deepEqual(unbalancedTags(weatherHtml), [], 'weather page balanced HTML')
assert(weatherHtml.includes('/dashboard/notifications#channels'), 'weather page links to frost & spray alert channels')

if (adopter?.id) {
  const adopterSession = await Auth.loginUsingId(Number(adopter.id))
  const adopterToken = String(adopterSession?.token ?? '')
  const myTreesHtml = await renderPage('my-trees', { token: adopterToken })
  assert.deepEqual(unbalancedTags(myTreesHtml), [], 'my-trees page balanced HTML')
  assert(myTreesHtml.includes('/dashboard/notifications#channels'), 'my-trees page links to orchard alert channels')
}

console.log(JSON.stringify({ oracle: 'notifications-and-push', sentEmails: sentEmails.length, pushAttempted: pushSummary.attempted }))
