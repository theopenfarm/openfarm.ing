import assert from 'node:assert/strict'
import process from 'node:process'
import { getTwoFactorState } from '@stacksjs/auth'
import { assignRole, createRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import SendStaffInvitation from '../../app/Jobs/SendStaffInvitation'
import { eraseAccount } from '../../app/Support/account-erasure/erase'
import { collectAccountExport } from '../../app/Support/account-export'
import { canImpersonateUsers } from '../../app/Support/impersonation'
import { listUserInbox } from '../../app/Support/notifications/inbox'
import { isStaff } from '../../app/Support/staff-access'
import { acceptInvitation, invitationFor, inviteAdministrator, listAdministrators, openInvitations, removeAdministrator } from '../../app/Support/staff-invitations'
import { sendAdministratorPasswordLink } from '../../app/Support/staff-password-link'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { submit, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

assert(process.env.DB_DATABASE_PATH, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, process.env.DB_DATABASE_PATH, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const sent: { to: string, subject: string, body: string }[] = []
onMailSent(({ message }) => {
  const to = Array.isArray(message.to) ? message.to[0] : message.to
  sent.push({ to: typeof to === 'string' ? to : String(to?.address ?? ''), subject: String(message.subject ?? ''), body: `${message.text}\n${message.html}` })
})

const notices = async (userId: number, type: string) => (await listUserInbox(userId)).items.filter(item => item.type === type).length
const where = (response: Response) => response.headers.get('location')
const INVITE = '/api/dashboard/staff/invitations'
const ACCEPT = '/api/account/admin-invitation/accept'
const main = (page: string) => page.slice(page.indexOf('<main'), page.indexOf('</main>'))

const chris = await visitor('first@example.test', { name: 'First Admin' })
const second = await visitor('second@example.test', { name: 'Second Admin' })
const farmer = await visitor('farmer@example.test', { name: 'Fritz Farmer' })
const robert = await visitor('robert@example.test', { name: 'Robert New', verified: false })
await createRole('admin', 'web')
await assignRole({ id: chris.id }, 'admin')
await assignRole({ id: second.id }, 'admin')
const twoFactor = async (id: number) => {
  await db.updateTable('users').set({ two_factor_enabled: 1, two_factor_secret: 'sealed-for-this-test' } as never).where('id', '=', id).execute()
  assert.equal((await getTwoFactorState(id)).enabled, true)
}

// 1. Only administrators reach the page and its forms, and only after confirming who they are.
assert.equal(where(await submit(INVITE, { email: 'robert@example.test' })), `/login?next=${encodeURIComponent('/dashboard/staff')}`)
assert.equal(where(await submit(INVITE, { email: 'robert@example.test' }, { token: farmer.token })), '/dashboard')
assert.equal((await submit(INVITE, { email: 'robert@example.test' }, { token: farmer.token, json: true })).status, 404, 'nobody else learns that it exists')
assert.equal(where(await submit(INVITE, { email: 'robert@example.test' }, { token: chris.token })), `/account/confirm?next=${encodeURIComponent('/dashboard/staff')}`)
assert.equal((await submit(INVITE, { email: 'robert@example.test' }, { token: chris.token, json: true })).status, 403)
assert.deepEqual(await openInvitations(), [], 'nothing happened yet')
const farmerPage = main(await renderPage('dashboard/staff', { token: farmer.token }))
assert(!farmerPage.includes('/api/dashboard/staff') && !farmerPage.includes('first@example.test'))
assert(!main(await renderPage('dashboard/staff', {})).includes('/api/dashboard/staff'))

// 2. An invitation goes out by email, once per address, without a secret in it.
noteCredentialCheck(chris.token, chris.id)
for (const wrong of ['', 'not an address', 'a@b'])
  assert.equal(where(await submit(INVITE, { email: wrong }, { token: chris.token })), '/dashboard/staff?e=email')
assert.equal(where(await submit(INVITE, { email: 'SECOND@example.test' }, { token: chris.token })), '/dashboard/staff?e=already')
assert.equal(where(await submit(INVITE, { email: ' Robert@Example.test ' }, { token: chris.token, referer: '/de/dashboard/staff' })), '/de/dashboard/staff?ok=invited')
const [invitation] = await openInvitations()
assert.equal(invitation?.email, 'robert@example.test')
assert.equal(invitation.invitedBy, 'first@example.test')
assert.equal(sent.length, 1)
assert.equal(sent[0]!.to, 'robert@example.test')
assert.match(sent[0]!.subject, /eingeladen/, 'in the language of the page, for somebody who never chose one')
assert(sent[0]!.body.includes('/de/account/admin-invitation'))
assert(!/\{\w+\}|\{\{|undefined/.test(sent[0]!.body), 'every placeholder is filled')
assert.equal((await submit(INVITE, { email: 'robert@example.test' }, { token: chris.token, json: true })).status, 201)
assert.deepEqual((await openInvitations()).map(open => open.id), [invitation.id], 'a second invitation renews the first')

for (const locale of ['en', 'de', 'nl'] as const) {
  sent.length = 0
  await (SendStaffInvitation.handle as (payload: unknown) => Promise<void>).call(SendStaffInvitation, { invitationId: invitation.id, locale })
  assert.equal(sent.length, 1, locale)
  assert(sent[0]!.body.includes('first@example.test') && !sent[0]!.body.includes('undefined') && !/\{\w+\}/.test(sent[0]!.body), locale)
}

// 3. The page tells an invited person what is still missing, and nobody else that there is an invitation.
const invited = async (token?: string) => main(await renderPage('account/admin-invitation', { token }))
assert((await invited()).includes('/register?next=/account/admin-invitation'))
const unproven = await invited(robert.token)
assert(!unproven.includes('first@example.test') && !unproven.includes(ACCEPT), 'an address nobody proved learns nothing')
assert((await invited(farmer.token)).includes('farmer@example.test'))
noteCredentialCheck(robert.token, robert.id)
assert.equal(where(await submit(ACCEPT, {}, { token: robert.token })), '/account/admin-invitation?e=verify')
await db.updateTable('users').set({ email_verified_at: new Date().toISOString() } as never).where('id', '=', robert.id).execute()
const withoutTwo = await invited(robert.token)
assert(withoutTwo.includes('first@example.test') && withoutTwo.includes('/two-factor/setup') && !withoutTwo.includes(ACCEPT))
assert.equal(where(await submit(ACCEPT, {}, { token: robert.token })), '/account/admin-invitation?e=two_factor')
assert.equal(await isStaff(robert.id), false)

// 4. With two factors on, and confirmed, they accept and get what every administrator has.
await twoFactor(robert.id)
assert((await invited(robert.token)).includes(ACCEPT))
assert((await renderPage('two-factor/setup', { token: robert.token })).includes('/account/admin-invitation'), 'the setup leads back')
assert.equal(where(await submit(ACCEPT, {}, { token: farmer.token })), `/account/confirm?next=${encodeURIComponent('/account/admin-invitation')}`)
await twoFactor(farmer.id)
noteCredentialCheck(farmer.token, farmer.id)
assert.equal(where(await submit(ACCEPT, {}, { token: farmer.token })), '/account/admin-invitation?e=gone', 'an invitation is for its own address alone')
assert.equal(await isStaff(farmer.id), false)
assert.equal(where(await submit(ACCEPT, {}, { token: robert.token })), '/dashboard/staff?ok=joined')
assert.equal(await isStaff(robert.id), true)
assert.equal(await canImpersonateUsers(robert.id), true)
assert.equal(await invitationFor('robert@example.test'), null, 'used up')
assert.equal(where(await submit(ACCEPT, {}, { token: robert.token })), '/account/admin-invitation?e=gone')
assert.equal(await notices(second.id, 'staff.joined'), 1, 'the others are told')
assert.equal(await notices(robert.id, 'staff.joined'), 0)
assert((await invited(robert.token)).includes('/dashboard/community'))

// 5. The page lists who has access; the new administrator sees it too.
const page = main(await renderPage('dashboard/staff', { token: robert.token }))
for (const email of ['first@example.test', 'second@example.test', 'robert@example.test'])
  assert(page.includes(email), email)
assert(page.includes(`/api/dashboard/staff/${chris.id}/remove`) && !page.includes(`/api/dashboard/staff/${robert.id}/remove`), 'nobody removes themselves')
for (const code of ['ok=invited', 'ok=withdrawn', 'ok=removed', 'ok=joined', 'e=email', 'e=already', 'e=limit', 'e=self', 'e=gone']) {
  const shown = await renderPage('dashboard/staff', { token: chris.token, query: code })
  assert.match(shown, /class="console-banner console-banner-(?:ok|error)">[^<]{8,}</, code)
  assert.deepEqual(unbalancedTags(shown), [], code)
}

// An administrator whose account was made for them gets a link to choose a password, and nobody else does.
sent.length = 0
assert.equal(await sendAdministratorPasswordLink(' Second@Example.test '), 'sent')
assert.deepEqual(sent.map(message => message.to), ['second@example.test'])
assert.match(sent[0]!.subject, /^Choose your .+ password$/)
assert.match(sent[0]!.body, /Hello Second Admin,/)
assert(sent[0]!.body.includes('/reset-password?token=') && sent[0]!.body.includes('/two-factor/setup') && sent[0]!.body.includes('48 hours'))
assert.equal(await sendAdministratorPasswordLink('second@example.test'), 'wait', 'not twice in a row')
for (const other of ['farmer@example.test', 'nobody@example.test'])
  assert.equal(await sendAdministratorPasswordLink(other), 'unknown')
assert.equal(sent.length, 1)

// 6. An invitation can be withdrawn, and runs out by itself.
const later = await inviteAdministrator('marvin@example.test', chris.id)
assert(later.ok)
assert.equal(where(await submit(`${INVITE}/${later.id}/withdraw`, {}, { token: chris.token })), '/dashboard/staff?ok=withdrawn')
assert.equal(where(await submit(`${INVITE}/${later.id}/withdraw`, {}, { token: chris.token })), '/dashboard/staff?e=gone')
sent.length = 0
await (SendStaffInvitation.handle as (payload: unknown) => Promise<void>).call(SendStaffInvitation, { invitationId: later.id })
assert.equal(sent.length, 0, 'one taken back is not announced')
const marvin = await visitor('marvin@example.test', { name: 'Marvin' })
await twoFactor(marvin.id)
const asked = new Date()
assert((await inviteAdministrator('marvin@example.test', chris.id, asked)).ok)
const person = { id: marvin.id, email: marvin.email, emailVerified: true }
assert.equal(await acceptInvitation(person, new Date(asked.getTime() + 8 * 86_400_000)), 'gone', 'after a week it is over')
const both = await Promise.all([acceptInvitation(person), acceptInvitation(person)])
assert.deepEqual(both.sort(), ['accepted', 'gone'], 'accepted once, even when pressed twice')

// 7. Access is taken back at once, never one's own, and never the last one's.
const removal = (id: number, token: string) => submit(`/api/dashboard/staff/${id}/remove`, {}, { token })
assert.equal(where(await removal(chris.id, chris.token)), '/dashboard/staff?e=self')
assert.equal(where(await removal(farmer.id, chris.token)), '/dashboard/staff?e=gone')
assert((await inviteAdministrator('friend@example.test', robert.id)).ok)
assert.equal(where(await removal(robert.id, chris.token)), '/dashboard/staff?ok=removed')
assert.equal(await invitationFor('friend@example.test'), null, 'and whoever they invited does not get in either')
assert.equal(await isStaff(robert.id), false)
assert.equal(await canImpersonateUsers(robert.id), false)
assert.equal(where(await submit(INVITE, { email: 'friend@example.test' }, { token: robert.token })), '/dashboard', 'somebody removed invites nobody')
assert.equal(await notices(second.id, 'staff.removed'), 1)
assert.equal(await removeAdministrator(marvin.id, chris.id), 'removed')
assert.equal(await removeAdministrator(second.id, chris.id), 'removed')
assert.deepEqual((await listAdministrators()).map(admin => admin.id), [chris.id])

// 8. An invitation belongs to whoever it was sent to: it is in their copy, and goes with their account.
assert((await inviteAdministrator('farmer@example.test', chris.id)).ok)
const subject = { id: farmer.id, name: 'Fritz Farmer', email: farmer.email, emailVerified: true }
const copy = await collectAccountExport(subject) as Record<string, any[]>
assert.equal(copy.administratorInvitations?.[0]?.email, 'farmer@example.test')
assert(!JSON.stringify(copy.administratorInvitations).includes('invited_by'))
await eraseAccount(subject as Parameters<typeof eraseAccount>[0])
assert.equal(await invitationFor('farmer@example.test'), null)
assert(!JSON.stringify(await db.selectFrom('staff_invitations').selectAll().execute()).includes('farmer@example.test'))

console.log(JSON.stringify({ oracle: 'staff-access' }))
