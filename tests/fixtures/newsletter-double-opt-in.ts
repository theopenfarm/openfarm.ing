import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { drainDeferredCallbacks, serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { renderTemplate } from '@stacksjs/stx/render'
import en from '../../resources/translations/en.json'
import {
  CONFIRM_RESEND_MINUTES,
  emailFromConfirmToken,
  emailFromUnsubscribeToken,
  newsletterConfirmToken,
  newsletterUnsubscribeToken,
  purgeUnconfirmedSignups,
} from '../../app/Support/newsletter'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const mailed: string[] = []
onMailSent(({ message }) => {
  for (const recipient of Array.isArray(message.to) ? message.to : [message.to])
    mailed.push(`${typeof recipient === 'string' ? recipient : String(recipient?.address ?? '')} ${String(message.subject ?? '')}`)
})
/** Mail goes out after the response: wait for that work to finish, then read what was sent to `address`. */
async function mailTo(address: string): Promise<string[]> {
  assert(await drainDeferredCallbacks(10_000), 'the after-response work finished')
  return mailed.filter(line => line.startsWith(`${address} `))
}

const origin = 'http://localhost'
const formHeaders = { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin' }

async function send(path: string, init: RequestInit): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, init))
  assert(response instanceof Response)
  return response
}
const signUp = (email: string) => send('/api/email/subscribe', { method: 'POST', headers: { ...formHeaders, Referer: `${origin}/` }, body: new URLSearchParams({ email, source: 'footer', return: '/' }).toString() })
const confirm = (token: string, page = '/subscribe/confirm') => send('/api/email/subscribe/confirm', { method: 'POST', headers: { ...formHeaders, Referer: `${origin}${page}` }, body: new URLSearchParams({ token }).toString() })
const unsubscribeForm = (token: string) => send('/api/email/unsubscribe', { method: 'POST', headers: { ...formHeaders, Referer: `${origin}/unsubscribe` }, body: new URLSearchParams({ token }).toString() })

async function subscriber(email: string): Promise<{ status: string, updated_at: string | null } | undefined> {
  return await db.selectFrom('subscribers').where('email', '=', email).select(['status', 'updated_at']).executeTakeFirst() as { status: string, updated_at: string | null } | undefined
}
async function consents(email: string): Promise<{ locale: string, source: string, requested_at: string, confirmed_at: string }[]> {
  return await db.selectFrom('newsletter_consents').where('email', '=', email).selectAll().execute() as { locale: string, source: string, requested_at: string, confirmed_at: string }[]
}

// --- Tokens: each kind only does its own job, and only untampered ---------
const ana = 'ana@example.test'
assert.equal(emailFromConfirmToken(newsletterConfirmToken(ana)), ana)
assert.equal(emailFromConfirmToken(newsletterUnsubscribeToken(ana)), null, 'an unsubscribe token cannot confirm')
assert.equal(emailFromUnsubscribeToken(newsletterConfirmToken(ana)), null, 'a confirmation token cannot unsubscribe')
const [payload, signature] = newsletterConfirmToken(ana).split('.')
const forged = `${Buffer.from(JSON.stringify({ email: 'mallory@example.test', exp: 4102444800, iss: 'stacks', scope: 'newsletter-confirm' })).toString('base64url')}.${signature}`
assert.equal(emailFromConfirmToken(forged), null, 'a payload with another address fails the signature')
assert.equal(emailFromConfirmToken(`${payload}.${signature}x`), null)
for (const junk of ['', 'abc', 42, null, 'x'.repeat(4000)])
  assert.equal(emailFromConfirmToken(junk), null, String(junk).slice(0, 20))

// --- Signup: pending, one request, same answer for everyone ---------------
assert.equal((await signUp(ana)).headers.get('location'), '/subscribed')
assert.equal((await subscriber(ana))?.status, 'pending')
assert.equal((await mailTo(ana)).length, 1, 'one confirmation request')
assert.deepEqual(await consents(ana), [], 'no consent before confirming')

// Signing up again straight away answers the same and sends nothing more...
const json = await send('/api/email/subscribe', { method: 'POST', headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin }, body: JSON.stringify({ email: ana, source: 'footer' }) })
assert.deepEqual(await json.json(), { success: true, status: 'pending' })
assert.equal((await mailTo(ana)).length, 1, `no second request within ${CONFIRM_RESEND_MINUTES} minutes`)
// ...but once the wait is over it sends the request again.
function sqlAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ')
}
await db.updateTable('subscribers').set({ updated_at: sqlAgo(CONFIRM_RESEND_MINUTES + 1) }).where('email', '=', ana).execute()
await signUp(ana)
assert.equal((await mailTo(ana)).length, 2, 'a second request after the wait')

// --- The confirm page asks before it confirms ------------------------------
async function render(view: string, url: string, locale: 'en' | 'de' | 'nl' = 'en'): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  scope.requestContext = { url: () => `${origin}${url}`, cookie: () => null }
  scope.__stxServeContext = { locale }
  return await renderTemplate(resolve(`resources/views/${view}.stx`), {
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
}
const anaToken = newsletterConfirmToken(ana)
const confirmPage = await render('subscribe/confirm', `/subscribe/confirm?token=${encodeURIComponent(anaToken)}`)
assert(confirmPage.includes('action="/api/email/subscribe/confirm"') && confirmPage.includes(`value="${anaToken}"`), 'the page posts the token')
assert(confirmPage.includes(ana), 'and names the address')
assert.equal((await subscriber(ana))?.status, 'pending', 'opening the page confirms nothing')
const badPage = await render('subscribe/confirm', `/subscribe/confirm?token=${encodeURIComponent(newsletterUnsubscribeToken(ana))}`)
assert(badPage.includes('{t:subscribeConfirm.invalidTitle}') && !badPage.includes('<form method="post"'), 'a wrong token gets no button')

const refusedCode = await render('subscribe/confirm', `/subscribe/confirm?token=${encodeURIComponent(anaToken)}&e=invalid`)
assert(refusedCode.includes('{t:subscribeConfirm.invalidTitle}') && !refusedCode.includes(`value="${anaToken}"`), 'e=invalid shows the refusal')

// --- Confirming ------------------------------------------------------------
for (const wrong of [newsletterUnsubscribeToken(ana), forged, 'nonsense']) {
  const refused = await confirm(wrong)
  assert.equal(refused.status, 303)
  assert.equal(refused.headers.get('location'), '/subscribe/confirm?e=invalid')
}
assert.equal((await subscriber(ana))?.status, 'pending', 'refused tokens change nothing')

const done = await confirm(anaToken, '/de/subscribe/confirm')
assert.equal(done.headers.get('location'), '/de/subscribed?confirmed=1')
assert.equal((await subscriber(ana))?.status, 'subscribed')
const [consent, ...more] = await consents(ana)
assert(consent && more.length === 0, 'one consent record')
assert.equal(consent.locale, 'de')
assert.equal(consent.source, 'footer')
assert(consent.requested_at && consent.confirmed_at && consent.requested_at <= consent.confirmed_at, 'when it was asked for and given')
const afterConfirm = (await mailTo(ana)).length
assert.equal(afterConfirm, 3, 'two requests, then the welcome')

// Confirming twice is harmless: no second consent, no second welcome.
assert.equal((await confirm(anaToken)).headers.get('location'), '/subscribed?confirmed=1')
assert.equal((await consents(ana)).length, 1)
assert.equal((await mailTo(ana)).length, afterConfirm)
// Signing up again while subscribed sends nothing and changes nothing.
await signUp(ana)
assert.equal((await subscriber(ana))?.status, 'subscribed')
assert.equal((await mailTo(ana)).length, afterConfirm)

// --- Unsubscribing (tests/fixtures/newsletter-unsubscribe.ts covers the links) ---
// A confirmation token cannot unsubscribe, nor an unsubscribe token confirm.
const anaOut = newsletterUnsubscribeToken(ana)
assert.equal((await unsubscribeForm(anaToken)).headers.get('location'), '/unsubscribe?e=invalid')
assert.equal((await subscriber(ana))?.status, 'subscribed')
assert.equal((await unsubscribeForm(anaOut)).headers.get('location'), '/unsubscribe?done=1')
assert.equal((await subscriber(ana))?.status, 'unsubscribed')
// An old confirmation link does not undo the opt-out.
assert.equal((await confirm(anaToken)).headers.get('location'), '/subscribe/confirm?e=invalid')
assert.equal((await subscriber(ana))?.status, 'unsubscribed')
assert.equal((await consents(ana)).length, 1, 'the consent record stays as evidence')

// Signing up again asks for confirmation again.
await signUp(ana)
assert.equal((await subscriber(ana))?.status, 'pending')
assert.equal((await mailTo(ana)).length, afterConfirm + 1, 'a fresh request')

// A pending signup can be withdrawn with its own unsubscribe link too.
const ben = 'ben@example.test'
await signUp(ben)
assert.equal((await unsubscribeForm(newsletterUnsubscribeToken(ben))).headers.get('location'), '/unsubscribe?done=1')
assert.equal((await subscriber(ben))?.status, 'unsubscribed')
assert.equal((await confirm(newsletterConfirmToken(ben))).headers.get('location'), '/subscribe/confirm?e=invalid', 'and its confirmation link stops working')

// --- The landing page says what happens next -------------------------------
const pending = await render('subscribed', '/subscribed')
assert(pending.includes('{t:subscribed.pendingTitle}') && !pending.includes('{t:subscribed.title}'))
const welcomed = await render('subscribed', '/subscribed?confirmed=1')
assert(welcomed.includes('{t:subscribed.title}') && !welcomed.includes('{t:subscribed.pendingTitle}'))
assert(en.subscribed.pendingBody.includes('week'), 'the page states the same retention the purge applies')

// --- Purging signups nobody confirmed --------------------------------------
const stale = 'stale@example.test'
await signUp(stale)
await db.updateTable('subscribers').set({ updated_at: sqlAgo(8 * 24 * 60) }).where('email', '=', stale).execute()
const purged = await purgeUnconfirmedSignups()
assert.equal(purged, 1, 'only the expired pending signup')
assert.equal(await subscriber(stale), undefined)
assert.equal((await db.selectFrom('subscriber_emails').where('email', '=', stale).selectAll().execute()).length, 0, 'with its signup log row')
assert.equal((await subscriber(ana))?.status, 'pending', 'a fresh pending signup stays')
assert.equal((await subscriber(ben))?.status, 'unsubscribed', 'an opt-out stays on record')
assert.equal((await db.selectFrom('subscriber_emails').where('email', '=', ana).selectAll().execute()).length, 1, 'signup log rows link to their subscriber')

// More lapsed signups than one batch holds are all purged, and a signup whose
// link was re-sent within the week is kept.
const lapsedRows = Array.from({ length: 450 }, (_, i) => ({ email: `lapsed-${i}@example.test`, status: 'pending', source: 'homepage', updated_at: sqlAgo(9 * 24 * 60) }))
for (let i = 0; i < lapsedRows.length; i += 100)
  await db.insertInto('subscribers').values(lapsedRows.slice(i, i + 100) as any).execute()
await db.insertInto('subscribers').values({ email: 'renewed@example.test', status: 'pending', source: 'homepage', updated_at: sqlAgo(60) } as any).execute()
assert.equal(await purgeUnconfirmedSignups(), 450, 'every lapsed signup, across batches')
assert.equal((await db.selectFrom('subscribers').where('email', 'like', 'lapsed-%').selectAll().execute()).length, 0)
assert.equal((await subscriber('renewed@example.test'))?.status, 'pending', 'a renewed signup stays')

console.log(JSON.stringify({ oracle: 'newsletter-double-opt-in', purged }))
