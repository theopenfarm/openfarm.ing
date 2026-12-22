import assert from 'node:assert/strict'
import { authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const sent: { to: string, text: string, html: string }[] = []
onMailSent(({ message }) => {
  const to = Array.isArray(message.to) ? message.to : [message.to]
  for (const recipient of to) {
    sent.push({
      to: typeof recipient === 'string' ? recipient : String(recipient?.address ?? ''),
      text: String(message.text ?? ''),
      html: String(message.html ?? ''),
    })
  }
})

const origin = 'http://localhost'
const email = 'verify-farmer@example.test'

async function call(path: string, init: { method?: string, body?: Record<string, string>, cookie?: string, accept?: string } = {}): Promise<Response> {
  const headers = new Headers({ Accept: init.accept ?? 'application/json', Origin: origin, 'Sec-Fetch-Site': 'same-origin' })
  if (init.cookie)
    headers.set('Cookie', `${authCookieName()}=${init.cookie}`)
  if (init.body)
    headers.set('Content-Type', 'application/json')
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  }))
  assert(response instanceof Response)
  return response
}

function linkFor(userId: number): { path: string, token: string } {
  // The welcome mail goes out beside it, in either order.
  const mailed = sent.filter(message => message.to === email && message.text.includes('/api/auth/verify-email/')).at(-1)
  assert(mailed, 'a verification mail was sent to the new address')
  const match = `${mailed.text}\n${mailed.html}`.match(/https?:\/\/[^\s"'<>]+\/api\/auth\/verify-email\/(\d+)\/([a-f0-9]{64})/)
  assert(match, 'the mail carries the app verification link')
  assert.equal(Number(match[1]), userId, 'the link names the new account')
  return { path: `/api/auth/verify-email/${match[1]}/${match[2]}`, token: match[2]! }
}

async function verifiedAt(userId: number): Promise<unknown> {
  const row = await db.selectFrom('users').where('id', '=', userId).select(['email_verified_at']).executeTakeFirst()
  assert(row)
  return row.email_verified_at
}

// 1. Sign-up mails a link and leaves the address unverified.
const signUp = await call('/api/auth/sign-up', { method: 'POST', body: { name: 'Verify Farmer', email, password: 'a-long-enough-password-1234' } })
assert.equal(signUp.status, 202, 'sign-up succeeds')
const signedIn = await call('/api/auth/sign-in', { method: 'POST', body: { email, password: 'a-long-enough-password-1234' } })
assert.equal(signedIn.status, 200, 'the new account can sign in before its address is confirmed')
const { token: session } = await signedIn.json() as { token: string }
const user = await db.selectFrom('users').where('email', '=', email).select(['id']).executeTakeFirst()
assert(user)
const userId = Number(user.id)
assert.equal(await verifiedAt(userId), null, 'a password sign-up starts unverified')
const first = linkFor(userId)

// 2. A forged token is refused and changes nothing.
const forged = await call(`/api/auth/verify-email/${userId}/${'0'.repeat(64)}`)
assert.equal(forged.status, 422, 'a forged token is refused')
assert.equal(await verifiedAt(userId), null)

// 3. Resend is limited to one link a minute, and replaces the previous token.
const tooSoon = await call('/api/auth/verification-notification', { method: 'POST', cookie: session })
assert.equal(tooSoon.status, 429, 'a second link within a minute is refused')
await db.updateTable('email_verifications').set({ created_at: '2000-01-01 00:00:00' }).where('user_id', '=', userId).execute()
const resent = await call('/api/auth/verification-notification', { method: 'POST', cookie: session })
assert.equal(resent.status, 200, 'resend after the spacing succeeds')
const second = linkFor(userId)
assert.notEqual(second.token, first.token, 'resend issues a new token')
assert.equal((await call(first.path)).status, 422, 'the superseded link no longer works')

// 4. A resend needs a signed-in caller from this site.
assert.equal((await call('/api/auth/verification-notification', { method: 'POST' })).status, 401, 'resend needs a session')
const crossSite = await serverResponse(new Request(`${origin}/api/auth/verification-notification`, {
  method: 'POST',
  headers: { 'Accept': 'application/json', 'Origin': 'https://attacker.example', 'Sec-Fetch-Site': 'cross-site', 'Cookie': `${authCookieName()}=${session}` },
}))
assert(crossSite instanceof Response)
assert.equal(crossSite.status, 403, 'a cross-site resend is refused')

// 5. The current link verifies once; a browser lands on the account page.
const followed = await call(second.path, { accept: 'text/html', cookie: session })
assert.equal(followed.status, 303, 'a browser is redirected')
assert.equal(followed.headers.get('location'), '/account?ok=email_verified')
assert.notEqual(await verifiedAt(userId), null, 'the address is now verified')
const replay = await call(second.path, { accept: 'text/html', cookie: session })
assert.equal(replay.headers.get('location'), '/account?e=verify_link', 'a used link is refused')
assert.equal((await call(second.path, { accept: 'text/html' })).headers.get('location'), '/login?e=verify_link', 'opened where nobody is signed in, it lands on the sign-in page')

// 6. A verified account is told so instead of being mailed again.
const mailsBefore = sent.length
const afterVerify = await call('/api/auth/verification-notification', { method: 'POST', cookie: session })
assert.equal(afterVerify.status, 200)
assert.equal(sent.length, mailsBefore, 'no mail for a verified account')

console.log(JSON.stringify({ oracle: 'email-verification', mailedOnSignUp: true, forgedRefused: true, resendSpaced: true, resendReplacesToken: true, resendNeedsSession: true, crossSiteRefused: true, singleUse: true, verified: true }))
await log.flush()
