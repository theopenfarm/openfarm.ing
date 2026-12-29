import assert from 'node:assert/strict'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { withOwnWording } from '../../app/Support/framework-mail'
import { createHoldingSseResponse, holdingSseSubscriberCount } from '../../app/Support/realtime/stream-hub'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const sent: { to: string, subject: string, text: string, html: string }[] = []
onMailSent(({ message }) => {
  for (const recipient of Array.isArray(message.to) ? message.to : [message.to])
    sent.push({ to: typeof recipient === 'string' ? recipient : String(recipient?.address ?? ''), subject: String(message.subject ?? ''), text: String(message.text ?? ''), html: String(message.html ?? '') })
})

const origin = 'http://localhost'
const email = 'reset-farmer@example.test'
const oldPassword = 'the-first-password-1234'
const newPassword = 'a-brand-new-password-5678'

async function call(path: string, body: Record<string, string>, as: 'json' | 'form' = 'json', from = origin): Promise<Response> {
  const headers = new Headers({ 'Accept': as === 'json' ? 'application/json' : 'text/html', 'Origin': from, 'Sec-Fetch-Site': from === origin ? 'same-origin' : 'cross-site' })
  headers.set('Content-Type', as === 'json' ? 'application/json' : 'application/x-www-form-urlencoded')
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers,
    body: as === 'json' ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  }))
  assert(response instanceof Response)
  return response
}
const signIn = (password: string) => call('/api/auth/sign-in', { email, password })
const forgot = (address: string, as: 'json' | 'form' = 'json', from = origin) => call('/api/auth/password/forgot', { email: address }, as, from)
const reset = (fields: Record<string, string>, as: 'json' | 'form' = 'json') => call('/api/auth/password/reset', fields, as)

const signUp = await call('/api/auth/sign-up', { name: 'Reset Farmer', email, password: oldPassword })
assert.equal(signUp.status, 202, 'sign-up succeeds')

// 1. An unknown address and a known one get the same answer; only the known one gets mail.
const unknown = await forgot('nobody@example.test')
const known = await forgot('  Reset-Farmer@Example.TEST ')
assert.equal(unknown.status, 200)
assert.equal(known.status, 200)
assert.deepEqual(await unknown.json(), await known.json(), 'the answer does not say whether the account exists')
// Sign-up's own emails (verification, welcome) are dispatched without being
// awaited, so the reset email is told apart by its link, not by its position.
const isReset = (message: { text: string, html: string }) => `${message.text}${message.html}`.includes('/reset-password?token=')
const resetMails = sent.filter(message => message.to === email && isReset(message))
assert.equal(resetMails.length, 1, 'one reset email, to the account holder')
assert(!sent.some(message => message.to === 'nobody@example.test'), 'nothing is sent to an unknown address')
const link = `${resetMails[0]!.text}\n${resetMails[0]!.html}`.match(/https?:\/\/[^\s"'<>]+\/reset-password\?token=([^&\s"'<>]+)&(?:amp;)?email=([^\s"'<>)&]+)/)
assert(link, 'the email links to the site\'s own reset page')
const token = decodeURIComponent(link[1]!)
assert.equal(decodeURIComponent(link[2]!), email)

// 2. A wrong token, a short password and a mismatch are refused and change nothing.
assert.equal((await reset({ email, token: 'not-the-token', password: newPassword, password_confirmation: newPassword })).status, 400)
assert.equal((await reset({ email, token, password: 'short', password_confirmation: 'short' })).status, 422)
assert.equal((await reset({ email, token, password: newPassword, password_confirmation: `${newPassword}x` })).status, 422)
assert.equal((await signIn(oldPassword)).status, 200, 'the old password still works until a reset succeeds')

// 3. The right token sets the new password, once.
const account = await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst() as { id: number }
const live = createHoldingSseResponse(1, { userId: Number(account.id) })
assert.equal(holdingSseSubscriberCount(1), 1)
assert.equal((await reset({ email, token, password: newPassword, password_confirmation: newPassword })).status, 200)
assert.equal(holdingSseSubscriberCount(1), 0, 'a live stream an old session had open ends with the reset')
await live.body?.cancel().catch(() => {})
assert.equal((await signIn(oldPassword)).status, 401, 'the old password stops working')
assert.equal((await signIn(newPassword)).status, 200, 'the new password works')
assert.equal((await reset({ email, token, password: `${newPassword}!`, password_confirmation: `${newPassword}!` })).status, 400, 'a used token is spent')

// 4. Browser form posts are answered with redirects, and a cross-site one is refused.
const formForgot = await forgot(email, 'form')
assert.equal(formForgot.status, 303)
assert.equal(new URL(formForgot.headers.get('location')!, origin).pathname + new URL(formForgot.headers.get('location')!, origin).search, '/forgot-password?sent=1')
const formBad = await reset({ email, token: 'nope', password: newPassword, password_confirmation: newPassword }, 'form')
assert.equal(formBad.status, 303)
assert.match(formBad.headers.get('location')!, /\/reset-password\?token=nope&email=[^&]+&e=link$/)
const crossSite = await forgot(email, 'form', 'https://evil.example')
assert(crossSite.status >= 400, 'a cross-site form post is refused')

// 5. A request from the German page gets the email in German, and its link opens the German reset page.
const germanEmail = 'reset-german@example.test'
assert.equal((await call('/api/auth/sign-up', { name: 'Bea', email: germanEmail, password: oldPassword })).status, 202)
const germanRequest = await serverResponse(new Request(`${origin}/api/auth/password/forgot`, {
  method: 'POST',
  headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Referer': `${origin}/de/forgot-password` },
  body: JSON.stringify({ email: germanEmail }),
}))
assert(germanRequest instanceof Response)
assert.equal(germanRequest.status, 200)
const germanMails = sent.filter(message => message.to === germanEmail && `${message.text}${message.html}`.includes('/reset-password?token='))
assert.equal(germanMails.length, 1, 'one reset email, to the German account holder')
assert.match(germanMails[0]!.subject, /^Passwort für .+ zurücksetzen$/)
assert.match(germanMails[0]!.html, /<html lang="de">/)
assert.match(`${germanMails[0]!.text}\n${germanMails[0]!.html}`, /https?:\/\/[^\s"'<>]+\/de\/reset-password\?token=/)

// 6. After the reset, the account is told, in the language of the page and the site's design.
const germanToken = `${germanMails[0]!.text}\n${germanMails[0]!.html}`.match(/\/de\/reset-password\?token=([^&\s"'<>]+)/)![1]!
const germanReset = await serverResponse(new Request(`${origin}/api/auth/password/reset`, {
  method: 'POST',
  headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Referer': `${origin}/de/reset-password` },
  body: JSON.stringify({ email: germanEmail, token: decodeURIComponent(germanToken), password: newPassword, password_confirmation: newPassword }),
}))
assert(germanReset instanceof Response)
assert.equal(germanReset.status, 200)
for (const [address, subject] of [[email, /^Your .+ password was changed$/], [germanEmail, /^Ihr Passwort für .+ wurde geändert$/]] as const) {
  let notice: typeof sent[number] | undefined
  for (let i = 0; i < 100 && !notice; i++) {
    notice = sent.find(message => message.to === address && subject.test(message.subject))
    if (!notice)
      await Bun.sleep(20)
  }
  assert(notice, `${address} hears that the password changed`)
  assert(notice.html.includes('mail-card'), 'in the design')
}
assert(!sent.some(message => message.subject.includes('has been changed')), 'and not a second time from the framework')

// 7. A notice that cannot be composed here goes out in the framework's words, and other mail is left alone.
const plain = { to: 'plain@example.test', subject: 'The framework\'s', text: 'Plain English' }
await withOwnWording(async () => { throw new Error('the design failed') }, () => mail.sendOrFail(plain))
await withOwnWording(async () => null, () => mail.sendOrFail(plain))
await mail.sendOrFail(plain)
assert.deepEqual(sent.filter(message => message.to === plain.to).map(message => message.subject), [plain.subject, plain.subject, plain.subject])

console.log(JSON.stringify({ oracle: 'password-reset', changeTold: true, neutralAnswer: true, linkToOwnPage: true, tokenSingleUse: true, formRedirects: true, germanEmail: true }))
