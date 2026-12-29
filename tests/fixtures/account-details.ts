import assert from 'node:assert/strict'
import process from 'node:process'
import { Auth } from '@stacksjs/auth'
import { database, email } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { CaptureEmailDriver } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { makeHash } from '@stacksjs/security'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { accountPreferences, digestUnsubscribeLinks } from '../../app/Support/account-preferences'
import { collectAccountExport } from '../../app/Support/account-export'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { holding, read, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(email.default, 'capture', 'mail is captured, not sent')
await injectGlobalAutoImports()

const PASSWORD = 'the-first-password-7741'
const owner = await visitor('old@example.test', { name: 'Ana Klien' })
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }])
await db.updateTable('users').set({ password: await makeHash(PASSWORD) } as any).where('id', '=', owner.id).execute()
await visitor('taken@example.test')

const row = async () => (await db.selectFrom('users').select(['name', 'email']).where('id', '=', owner.id).executeTakeFirst())!
const post = async (form: string, values: Record<string, string>, token = owner.token) => (await submit(`/api/account/${form}`, values, { token, referer: '/account' })).headers.get('Location')
/** Mail is sent after the change is stored, so give it a moment. */
const mailTo = async (address: string) => {
  for (let i = 0; i < 100; i++) {
    const found = CaptureEmailDriver.all().filter(message => String(message.to) === address)
    if (found.length > 0)
      return found
    await Bun.sleep(20)
  }
  return []
}

// Nobody signed out changes anything.
assert.equal(await post('name', { name: 'Somebody Else' }, 'ended'), '/login?next=%2Faccount')

// The name, under the rule sign-up applies.
assert.equal(await post('name', { name: 'win big at bit.ly/x' }), '/account?e=name#your-details')
assert.equal((await row()).name, 'Ana Klien')
assert.equal(await post('name', { name: ' Ana  Klein ' }), '/account?ok=name_saved#your-details')
assert.equal((await row()).name, 'Ana Klein')
assert((await renderPage('account', { token: owner.token })).includes('value="Ana Klein"'))

// The address: nothing moves without the password, nor before the link is followed.
assert.equal(await post('email', { email: 'new@example.test', password: 'not-it' }), '/account?e=email_password#your-details')
assert.equal(await post('email', { email: 'nonsense', password: PASSWORD }), '/account?e=email_invalid#your-details')
assert.equal(await post('email', { email: 'OLD@example.test', password: PASSWORD }), '/account?e=email_same#your-details')
// An address somebody else uses is not given away, and gets no mail.
assert.equal(await post('email', { email: 'taken@example.test', password: PASSWORD }), '/account?ok=email_sent#your-details')
assert.equal(CaptureEmailDriver.count(), 0)

assert.equal(await post('email', { email: 'new@example.test', password: PASSWORD }), '/account?ok=email_sent#your-details')
const [request] = await mailTo('new@example.test')
const link = String(request!.text).match(/https?:\/\/\S+(\/api\/account\/email\/confirm\/[^\s)]+)/)?.[1]
assert(link, 'the new address got the link')
assert.match(String(request!.subject), /^Confirm your new .+ email address$/)
assert(String(request!.html).includes('Hi Ana, please confirm') && String(request!.html).includes(link), 'in the site\'s design')
assert.equal((await row()).email, 'old@example.test', 'asking changes nothing')
assert.equal((await read(`${link}x`)).status, 422)
assert.equal((await row()).email, 'old@example.test', 'nor does a link that was tampered with')
assert.equal((await read(link)).status, 200)
assert.equal((await row()).email, 'new@example.test')
const told = await mailTo('old@example.test')
assert.equal(told.length, 1, 'the old address is told')
assert.match(String(told[0]!.subject), /^Your .+ email address was changed$/)
assert(String(told[0]!.html).includes('now uses new@example.test'), 'where the account went, in the site\'s design')
assert.equal((await read(link)).status, 422, 'the link works once')

// The password: the current one is needed, and every other session ends.
const elsewhere = await Auth.loginUsingId(owner.id)
const change = (current: string, next: string, again = next) => post('password', { current_password: current, password: next, password_confirmation: again })
const NEXT = 'a-second-password-9035'
assert.equal(await change('not-it', NEXT), '/account?e=password_current#your-details')
assert.equal(await change(PASSWORD, NEXT, 'something-else'), '/account?e=password_mismatch#your-details')
assert.equal(await change(PASSWORD, 'short'), '/account?e=password_length#your-details')
assert(await Auth.getUserFromToken(String(elsewhere!.token)), 'a refused change ends no session')
await post('preferences', { locale: 'de', weekly_digest: '1' })
CaptureEmailDriver.clear()
assert.equal(await change(PASSWORD, NEXT), '/account?ok=password_changed#your-details')
assert.equal(await Auth.getUserFromToken(String(elsewhere!.token)).catch(() => null) ?? null, null, 'the other session has ended')
assert((await renderPage('account', { token: owner.token })).includes('id="your-details"'), 'this one goes on')
assert.equal((await submit('/api/auth/sign-in', { email: 'new@example.test', password: PASSWORD })).headers.get('Location'), '/login?e=failed')
assert.equal((await submit('/api/auth/sign-in', { email: 'new@example.test', password: NEXT })).headers.get('Location'), '/dashboard')
const [notice] = await mailTo('new@example.test')
assert(String(notice!.subject).startsWith('Ihr Passwort'), 'the notice comes in the language the account chose')
assert.deepEqual(listHoldingAudit(farm.id, 10).map(entry => entry.action).filter(action => action.startsWith('account.')).sort(), ['account.email_changed', 'account.password_changed'])

// Both emails about a change of address come in the account's language, and so does the page the link opens.
CaptureEmailDriver.clear()
assert.equal(await post('email', { email: 'neu@example.test', password: NEXT }), '/account?ok=email_sent#your-details')
const [asked] = await mailTo('neu@example.test')
assert(String(asked!.subject).startsWith('Bestätigen Sie Ihre neue E-Mail-Adresse'))
const germanLink = String(asked!.text).match(/https?:\/\/\S+?(\/api\/account\/email\/confirm\/[^\s)]+)/)?.[1]
assert(germanLink?.endsWith('?lang=de'))
const opened = await serverResponse(new Request(`http://localhost${germanLink}`, { headers: { Accept: 'text/html' } })) as Response
assert.equal(opened.headers.get('Location'), '/de/account?ok=email_changed')
const [toldInGerman] = await mailTo('new@example.test')
assert(String(toldInGerman!.subject).startsWith('Ihre E-Mail-Adresse für'))
assert(String(toldInGerman!.html).includes('verwendet jetzt neu@example.test'))
await db.updateTable('users').set({ email: 'new@example.test' } as any).where('id', '=', owner.id).execute()

// The language and the digest. An unticked box is a choice, and neither page nor link undoes the other.
assert.equal(await post('preferences', { locale: 'fr', weekly_digest: '1' }), '/account?e=language#your-details')
assert.deepEqual(await accountPreferences(owner.id), { locale: 'de', weeklyDigest: true })
await post('preferences', { locale: 'nl' })
assert.deepEqual(await accountPreferences(owner.id), { locale: 'nl', weeklyDigest: false })
await post('preferences', { locale: 'nl', weekly_digest: '1' })
const exported = await collectAccountExport({ id: owner.id, name: 'Ana Klein', email: 'new@example.test', emailVerified: true })
assert.equal((exported.mailPreferences as { locale: string }[])[0]?.locale, 'nl', 'the choices are in the personal data export')

// The digest's link: opening it asks, the button or the mail client's own button stops it.
const links = digestUnsubscribeLinks('new@example.test', 'http://localhost', 'nl')
const token = new URL(links.page).searchParams.get('token')!
const asks = await renderPage('unsubscribe', { locale: 'nl', query: new URL(links.page).search.slice(1) })
assert(asks.includes('new@example.test') && asks.includes(`value="${token}"`))
assert.equal((await accountPreferences(owner.id)).weeklyDigest, true, 'opening the link changes nothing')
assert.equal((await submit(links.oneClick.replace('http://localhost', ''), { 'List-Unsubscribe': 'One-Click' }, { json: true })).status, 200)
assert.deepEqual(await accountPreferences(owner.id), { locale: 'nl', weeklyDigest: false })
assert.equal((await submit('/api/email/unsubscribe', { token })).headers.get('Location'), '/unsubscribe?done=digest')
assert((await renderPage('unsubscribe', { query: 'done=digest' })).includes('{t:unsubscribePage.digestDoneBody}'))
assert.equal((await submit('/api/email/unsubscribe', { token: `${token}x` })).headers.get('Location'), '/unsubscribe?e=invalid')

// Signing up on a German page makes German the language of the account's mail; signing in on another keeps it.
await submit('/api/auth/sign-up', { name: 'Rosa Klein', email: 'rosa@example.test', password: 'long-enough-for-this-1234' }, { referer: '/de/register' })
const rosa = Number((await db.selectFrom('users').select(['id']).where('email', '=', 'rosa@example.test').executeTakeFirst())!.id)
await submit('/api/auth/sign-in', { email: 'rosa@example.test', password: 'long-enough-for-this-1234' }, { referer: '/nl/login' })
assert.deepEqual(await accountPreferences(rosa), { locale: 'de', weeklyDigest: true })

console.log(JSON.stringify({ oracle: 'account-details' }))
