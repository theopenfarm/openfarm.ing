import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { createUnsubscribeToken, mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { renderTemplate } from '@stacksjs/stx/render'
import { emailFromUnsubscribeToken, newsletterUnsubscribeToken } from '../../app/Support/newsletter'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const origin = 'http://localhost'
async function send(path: string, init: RequestInit): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, init))
  assert(response instanceof Response)
  return response
}
const unsubscribeForm = (token: string) => send('/api/email/unsubscribe', {
  method: 'POST',
  headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin, 'Referer': `${origin}/unsubscribe`, 'Sec-Fetch-Site': 'same-origin' },
  body: new URLSearchParams({ token }).toString(),
})
async function status(email: string): Promise<string | undefined> {
  const row = await db.selectFrom('subscribers').where('email', '=', email).select(['status']).executeTakeFirst() as { status: string } | undefined
  return row?.status
}
async function render(url: string, locale: 'en' | 'de' | 'nl' = 'en'): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  scope.requestContext = { url: () => `${origin}${url}`, cookie: () => null }
  scope.__stxServeContext = { locale }
  return await renderTemplate(resolve('resources/views/unsubscribe.stx'), {
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
}

const cara = 'cara@example.test'
await db.insertInto('subscribers').values({ email: cara, status: 'subscribed', source: 'footer' }).execute()
const token = newsletterUnsubscribeToken(cara)

// Only an untampered token issued for unsubscribing names an address: not
// the framework's unscoped one for /_stacks/email/unsubscribe, not one issued
// for anything else, and not one whose payload was swapped.
assert.equal(emailFromUnsubscribeToken(token), cara)
const unscoped = createUnsubscribeToken(cara)
const otherScope = createUnsubscribeToken(cara, 3600, 'something-else')
const forged = `${Buffer.from(JSON.stringify({ email: 'mallory@example.test', exp: 4102444800, iss: 'stacks', scope: 'newsletter-unsubscribe' })).toString('base64url')}.${token.split('.')[1]}`
for (const wrong of [unscoped, otherScope, forged, '', 'nonsense'])
  assert.equal(emailFromUnsubscribeToken(wrong), null, wrong.slice(0, 20))

// Opening the link shows the page in the reader's language and changes nothing.
const opened = await send(`/api/email/unsubscribe?token=${encodeURIComponent(token)}`, { method: 'GET', headers: { Accept: 'text/html' } })
assert.equal(opened.status, 303)
assert.equal(opened.headers.get('location'), `/unsubscribe?token=${encodeURIComponent(token)}`)
const openedDe = await send(`/api/email/unsubscribe?token=${encodeURIComponent(token)}`, { method: 'GET', headers: { Accept: 'text/html', Cookie: 'locale=de' } })
assert.equal(openedDe.headers.get('location'), `/de/unsubscribe?token=${encodeURIComponent(token)}`)
assert.equal(await status(cara), 'subscribed', 'opening the link unsubscribes nobody')

const page = await render(`/unsubscribe?token=${encodeURIComponent(token)}`)
assert(page.includes('action="/api/email/unsubscribe"') && page.includes(`value="${token}"`), 'the page posts the token')
assert(page.includes(cara), 'and names the address')
const refusedPage = await render(`/unsubscribe?token=${encodeURIComponent(unscoped)}`, 'nl')
assert(refusedPage.includes('{t:unsubscribePage.invalidTitle}') && !refusedPage.includes('<form method="post" action="/api/email/unsubscribe"'), 'a wrong token gets no button')

// The action's refusal code is shown as such, whatever else the address holds.
const refusedCode = await render(`/unsubscribe?token=${encodeURIComponent(token)}&e=invalid`)
assert(refusedCode.includes('{t:unsubscribePage.invalidTitle}') && !refusedCode.includes(`value="${token}"`), 'e=invalid shows the refusal')

// A wrong token is refused and changes nothing.
for (const wrong of [unscoped, otherScope, forged])
  assert.equal((await unsubscribeForm(wrong)).headers.get('location'), '/unsubscribe?e=invalid')
assert.equal(await status(cara), 'subscribed')

// The mail client's own unsubscribe button (RFC 8058 one-click) unsubscribes.
const oneClick = await send(`/api/email/unsubscribe?token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' })
assert.equal(oneClick.status, 200)
assert.equal(await status(cara), 'unsubscribed')

// The page's button too, and a second time is harmless.
assert.equal((await unsubscribeForm(token)).headers.get('location'), '/unsubscribe?done=1')
assert.equal(await status(cara), 'unsubscribed')
assert((await render('/unsubscribe?done=1')).includes('{t:unsubscribePage.doneTitle}'))

// An address that was never on the list gets the same answer, and no row.
const stranger = 'stranger@example.test'
assert.equal((await unsubscribeForm(newsletterUnsubscribeToken(stranger))).headers.get('location'), '/unsubscribe?done=1')
assert.equal(await status(stranger), undefined)

// A framework campaign token (a bare UUID) still goes to the framework's action.
const campaign = await send('/api/email/unsubscribe?token=00000000-0000-4000-8000-000000000000', { method: 'GET', headers: { Accept: 'text/html' } })
assert.notEqual(campaign.status, 303, 'not sent to this app\'s page')

console.log(JSON.stringify({ oracle: 'newsletter-unsubscribe' }))
