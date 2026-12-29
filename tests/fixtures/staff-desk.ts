import assert from 'node:assert/strict'
import process from 'node:process'
import { passwordResets } from '@stacksjs/auth'
import { assignRole, createRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import NotifyTeamOfVisitBooking from '../../app/Actions/NotifyTeamOfVisitBooking'
import AuthPrune from '../../app/Jobs/AuthPrune'
import { eraseAccount } from '../../app/Support/account-erasure/erase'
import { collectAccountExport } from '../../app/Support/account-export'
import { listFarmPages } from '../../app/Support/admin/farm-list'
import { adminOverview, newVisitRequests } from '../../app/Support/admin/overview'
import { listPeople } from '../../app/Support/admin/people'
import { listVisitRequests, updateVisitRequest, visitCounts } from '../../app/Support/admin/visit-requests'
import { listUserInbox } from '../../app/Support/notifications/inbox'
import { sendAdministratorPasswordLink } from '../../app/Support/staff-password-link'
import { holding, submit, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

assert(process.env.DB_DATABASE_PATH, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, process.env.DB_DATABASE_PATH, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const sent: { to: string, subject: string }[] = []
onMailSent(({ message }) => {
  const to = Array.isArray(message.to) ? message.to[0] : message.to
  sent.push({ to: typeof to === 'string' ? to : String(to?.address ?? ''), subject: String(message.subject ?? '') })
})
const where = (response: Response) => response.headers.get('location')
const main = (page: string) => page.slice(page.indexOf('<main'), page.indexOf('</main>'))

const admin = await visitor('admin@example.test', { name: 'Ada Admin' })
const other = await visitor('other@example.test', { name: 'Otto Other' })
const unverifiedAdmin = await visitor('unverified-admin@example.test', { name: 'Una Unverified', verified: false })
const farmer = await visitor('farmer@example.test', { name: 'Fritz 100% Farmer' })
await createRole('admin', 'web')
await assignRole({ id: admin.id }, 'admin')
await assignRole({ id: other.id }, 'admin')
await assignRole({ id: unverifiedAdmin.id }, 'admin')

// An administrator without any farm on the site still gets the admin workspace nav directly to /dashboard/admin.
const emptySiteAdminPage = await renderPage('dashboard/admin', { token: admin.token })
assert(emptySiteAdminPage.includes('href="/dashboard/admin"'), 'verified admin top nav points directly to /dashboard/admin even on an empty site')
assert(!emptySiteAdminPage.includes('data-workspace-role="adopter"'), 'verified admin is not shown adopter workspace role')

// An unverified administrator gets none of the staff desk pages or sidebar links.
for (const page of ['admin', 'requests', 'directory', 'people', 'community'] as const) {
  const blocked = await renderPage(`dashboard/${page}`, { token: unverifiedAdmin.token })
  assert(!main(blocked).includes('/api/dashboard/'), `unverified admin blocked on ${page}`)
  assert(!blocked.includes('href="/dashboard/staff"'), `unverified admin has no staff rail link on ${page}`)
}

const farm = await holding(farmer, 'Hof Eins', [{ name: 'North', hectares: 4 }])

// 0. The dashboard leads an administrator without a farm to their own page, in their language, and leaves everybody else where they are.
const startOf = async (token: string, options: { locale?: 'de', query?: string } = {}) => {
  let to = ''
  await renderPage('dashboard', { token, ...options, onHeader: (name, value) => { to = name === 'Location' ? value : to } })
  return to
}
assert.equal(await startOf(admin.token), '/dashboard/admin')
assert.equal(await startOf(admin.token, { locale: 'de' }), '/de/dashboard/admin')
assert.equal(await startOf(admin.token, { query: `farm=${farm.id}` }), '')
assert.equal(await startOf(farmer.token), '')

const PAGES = ['admin', 'requests', 'directory', 'people'] as const

// 1. Nobody else sees these pages, and an empty site does not break them.
for (const page of PAGES) {
  const refused = await renderPage(`dashboard/${page}`, { token: farmer.token })
  assert(!main(refused).includes('/api/dashboard/') && !main(refused).includes('admin@example.test'), page)
  assert(!main(await renderPage(`dashboard/${page}`, {})).includes('admin@example.test'), page)
  for (const locale of ['en', 'de', 'nl'] as const)
    assert.deepEqual(unbalancedTags(await renderPage(`dashboard/${page}`, { token: admin.token, locale })), [], `${page} ${locale}`)
}

// 2. A request for a visit reaches every administrator, once, and waits on their page.
const visit = await db.insertInto('demo_requests').values({ name: 'Vera Visit', email: 'vera@example.test', farm_name: 'Verahof', segment: 'other', hectares: 12, message: '<b>Please come</b>', status: 'new', source: 'contact' } as never).returning(['id']).executeTakeFirst() as { id: number }
const booked = { id: visit.id, name: 'Vera Visit', email: 'vera@example.test', farm_name: 'Verahof' }
for (let i = 0; i < 2; i++)
  await (NotifyTeamOfVisitBooking.handle as (payload: unknown) => Promise<unknown>).call(NotifyTeamOfVisitBooking, booked)
const inbox = async (id: number) => (await listUserInbox(id)).items.filter(item => item.type === 'farm.staff')
assert.deepEqual((await inbox(admin.id)).map(item => item.href), ['/dashboard/requests'])
assert.equal((await inbox(other.id)).length, 1)
assert.equal((await inbox(farmer.id)).length, 0)
assert.deepEqual((await adminOverview(admin.id)).waiting, { visits: 1, claims: 0, listings: 0, reports: 0 })
const start = main(await renderPage('dashboard/admin', { token: admin.token }))
assert(start.includes('Verahof') && start.includes(`#request-${visit.id}`))
assert(start.includes('/two-factor/setup'), 'asked to protect the account')
await db.updateTable('users').set({ two_factor_enabled: 1, two_factor_secret: 'sealed-for-this-test' } as never).where('id', '=', other.id).execute()
assert(!main(await renderPage('dashboard/admin', { token: other.token })).includes('/two-factor/setup'))

// 3. An administrator writes down where it stands; the farmer cannot, and what was typed is shown as text.
const request = `/api/dashboard/requests/${visit.id}`
const list = main(await renderPage('dashboard/requests', { token: admin.token }))
assert(list.includes(request) && list.includes('mailto:vera@example.test') && !list.includes('<b>Please come'))
assert.equal(where(await submit(request, { status: 'closed' }, { token: farmer.token })), '/dashboard')
assert.equal((await submit(request, { status: 'closed' }, { token: farmer.token, json: true })).status, 404)
assert.equal(where(await submit(request, { status: 'nonsense', shown: 'new' }, { token: admin.token })), '/dashboard/requests?status=new&e=gone')
assert.equal(where(await submit('/api/dashboard/requests/999999', { status: 'closed' }, { token: admin.token })), '/dashboard/requests?status=all&e=gone')
assert.equal(where(await submit(request, { status: 'contacted', note: ' Called on Monday ', shown: 'new' }, { token: admin.token })), '/dashboard/requests?status=new&ok=saved')
assert.deepEqual(await visitCounts(), { new: 0, contacted: 1, scheduled: 0, closed: 0, all: 1 })
const [kept] = (await listVisitRequests({ status: 'contacted' })).rows
assert.equal(kept?.note, 'Called on Monday')
assert.equal(kept.handledBy, 'Ada Admin')
assert.equal((await adminOverview(admin.id)).waiting.visits, 0)
assert(main(await renderPage('dashboard/requests', { token: other.token, query: 'status=contacted' })).includes('Called on Monday'))

// 4. Search takes what was typed literally, and pages stay within the list.
assert.equal((await listVisitRequests({ search: 'verahof' })).total, 1)
assert.equal((await listVisitRequests({ search: '%' })).total, 0)
assert.deepEqual((await listPeople({ search: '100%' })).rows.map(person => person.id), [farmer.id])
assert.equal((await listPeople({ search: '_' })).total, 0)
assert.equal((await listPeople({ page: 99 })).page, 1)
for (let i = 0; i < 30; i++)
  await db.insertInto('demo_requests').values({ name: `Visitor ${i}`, email: 'VERA@example.test', status: 'new', source: 'home' } as never).execute()
const second = await listVisitRequests({ page: 2 })
assert.deepEqual([second.total, second.pages, second.rows.length], [31, 2, 6])
assert.equal(second.rows.at(-1)?.others, 30)
assert(main(await renderPage('dashboard/requests', { token: admin.token, query: 'status=all&page=2' })).includes('rel="prev"'))

// 5. Every farm page is listed with who runs it, and can be taken offline and put back from the list.
const profile = await db.insertInto('farm_profiles').values({ farm_id: farm.id, slug: 'hof-eins', name: 'Hof Eins', town: 'Kempten', status: 'published', source: 'owner', uuid: crypto.randomUUID() } as never).returning(['id']).executeTakeFirst() as { id: number }
assert.deepEqual((await listFarmPages({ search: 'kempten' })).rows.map(row => [row.name, row.runBy, row.status]), [['Hof Eins', 'farmer@example.test', 'published']])
const decide = (decision: string) => submit(`/api/dashboard/community/listings/${profile.id}`, { decision, from: 'directory' }, { token: admin.token })
assert(main(await renderPage('dashboard/directory', { token: admin.token })).includes('/farms/hof-eins'))
assert.equal(where(await decide('hide')), '/dashboard/directory?ok=hidden')
assert.equal((await listFarmPages({ status: 'hidden' })).total, 1)
assert(!main(await renderPage('dashboard/directory', { token: admin.token })).includes('href="/farms/hof-eins"'))
assert.equal(where(await decide('restore')), '/dashboard/directory?ok=restored')
assert.equal(where(await decide('restore')), '/dashboard/directory?e=gone')

// 6. Somebody who cannot sign in gets a link: two days for an administrator, the usual one for everybody else.
const link = (id: number, token: string, values = {}) => submit(`/api/dashboard/people/${id}/password-link`, values, { token })
assert.equal(where(await link(admin.id, farmer.token)), '/dashboard')
sent.length = 0
assert.equal(where(await link(farmer.id, admin.token)), '/dashboard/people?ok=link')
assert.equal(where(await link(other.id, admin.token, { from: 'staff' })), '/dashboard/staff?ok=link')
assert.equal(where(await link(other.id, admin.token)), '/dashboard/people?e=wait')
assert.equal(where(await link(999_999, admin.token)), '/dashboard/people?e=gone')
assert.deepEqual(sent.map(message => message.to), ['farmer@example.test', 'other@example.test'])
await db.updateTable('users').set({ disabled_at: new Date().toISOString() } as never).where('id', '=', farmer.id).execute()
assert.equal(where(await link(farmer.id, admin.token)), '/dashboard/people?e=gone')
await db.updateTable('users').set({ disabled_at: null } as never).where('id', '=', farmer.id).execute()
const people = main(await renderPage('dashboard/people', { token: admin.token }))
assert(people.includes('Hof Eins') && people.includes(`/people/${farmer.id}/password-link`) && !people.includes(`/people/${admin.id}/password-link`))

// 7. The nightly clean-up keeps a link that still works, and deletes one that is over.
const links = async (email: string) => (await db.selectFrom('password_resets').selectAll().where('email', '=', email).execute()).length
const age = (email: string, hours: number) => db.updateTable('password_resets').set({ created_at: new Date(Date.now() - hours * 3_600_000).toISOString().slice(0, 19).replace('T', ' ') } as never).where('email', '=', email).execute()
await db.deleteFrom('password_resets').execute()
assert.equal(await sendAdministratorPasswordLink('other@example.test'), 'sent')
await passwordResets('farmer@example.test').sendEmail({ deliver: async () => {} })
await age('other@example.test', 20)
await age('farmer@example.test', 49)
await (AuthPrune.handle as (payload: unknown) => Promise<void>).call(AuthPrune, {})
assert.equal(await links('other@example.test'), 1, 'the link sent yesterday still works today')
assert.equal(await links('farmer@example.test'), 0)

// Old automated requests stay available in All without displacing real enquiries.
const before = await visitCounts()
for (const [name, farm] of [['Bot123', 'SCAM SERVICE https://example.test'], ['JamesUndop', 'JamesUndop'], ['Anna Meyer', 'Anna Meyer']]) {
  await db.insertInto('demo_requests').values({ name, farm_name: farm, email: 'legacy@example.test', source: 'home', status: 'new' } as never).execute()
}
const campaigns = ['Browse SellAccs for marketing kits', 'READ THE NEWS AND EARN $500 PER MONTH', 'Submit openfarm.ing to the Google Search Index', 'MEABCD123456MAQRST', 'Laborum ad non. Nostrud occaecat tempor.', 'Egjnhdfhdfsdfhjk fkmdkdwdwkdwjj fkmfkengjkfmsdnfejfk']
for (const message of campaigns)
  await db.insertInto('demo_requests').values({ name: 'Visitor', farm_name: 'Example', message, email: 'legacy@example.test', source: 'home', status: 'new' } as never).execute()
assert.deepEqual(await visitCounts(), { ...before, new: before.new + 1, all: before.all + 3 + campaigns.length })
assert.equal(await newVisitRequests(), before.new + 1)
assert.equal((await adminOverview(admin.id)).waiting.visits, before.new + 1)
assert.equal((await listVisitRequests({ search: 'legacy' })).total, 3 + campaigns.length)
assert.deepEqual((await listVisitRequests({ status: 'new', search: 'legacy' })).rows.map(row => row.name), ['Anna Meyer'])

const hidden = (await listVisitRequests({ search: 'legacy' })).rows.filter(row => row.filtered)
assert.equal(hidden.length, campaigns.length + 2)
const recovered = hidden[0]!
assert(await updateVisitRequest(recovered.id, { status: 'new', note: 'Reviewed' }, admin.id))
assert.equal((await listVisitRequests({ status: 'new', search: 'legacy' })).total, 2)
assert.equal(await newVisitRequests(), before.new + 2)
const allRequests = main(await renderPage('dashboard/requests', { token: admin.token, locale: 'de', query: 'status=all' }))
assert(allRequests.includes('{t:adminDesk.filtered}') && allRequests.includes('{t:adminDesk.filteredHint}'))

// 8. The farmer's copy has the team's note without who wrote it, and a request stands when the administrator leaves.
const vera = await visitor('vera@example.test', { name: 'Vera Visit' })
const copy = await collectAccountExport({ id: vera.id, name: 'Vera Visit', email: vera.email, emailVerified: true }) as Record<string, any[]>
const own = copy.visitRequests?.find(row => Number(row.id) === visit.id)
assert.equal(own?.note, 'Called on Monday')
assert(!('handled_by' in own))
await eraseAccount({ id: admin.id, name: 'Ada Admin', email: admin.email, emailVerified: true } as Parameters<typeof eraseAccount>[0])
assert.equal((await listVisitRequests({ status: 'contacted' })).rows[0]?.handledBy, '')

console.log(JSON.stringify({ oracle: 'staff-desk' }))
