import assert from 'node:assert/strict'
import { authCookieName, register } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, onMailSent } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import SendPasswordResetLink from '../../app/Jobs/SendPasswordResetLink'
import SendSignUpEmail from '../../app/Jobs/SendSignUpEmail'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(process.env.QUEUE_DRIVER, 'database')
mail.fake()
await injectGlobalAutoImports()

const sent: { to: string, subject: string, body: string }[] = []
onMailSent(({ message }) => {
  for (const recipient of Array.isArray(message.to) ? message.to : [message.to])
    sent.push({ to: typeof recipient === 'string' ? recipient : String(recipient?.address ?? ''), subject: String(message.subject ?? ''), body: `${message.text}\n${message.html}` })
})

const origin = 'http://localhost'
const owner = 'owner@example.test'
const newcomer = 'newcomer@example.test'
const ownPassword = 'the-owners-own-password-1234'
await register({ email: owner, password: ownPassword, name: 'Owner' })

async function post(path: string, body: Record<string, string>, as: 'json' | 'form', page = '/register'): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers: {
      'Accept': as === 'json' ? 'application/json' : 'text/html',
      'Content-Type': as === 'json' ? 'application/json' : 'application/x-www-form-urlencoded',
      'Origin': origin,
      'Sec-Fetch-Site': 'same-origin',
      'Referer': `${origin}${page}`,
    },
    body: as === 'json' ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  }))
  assert(response instanceof Response)
  return response
}
const signUp = (email: string, as: 'json' | 'form', page?: string) => post('/api/auth/sign-up', { name: 'Somebody', email, password: 'a-guessers-password-9876' }, as, page)

/** Everything an outsider can see of an answer. */
async function visible(response: Response): Promise<unknown> {
  const headers = Object.fromEntries([...response.headers].filter(([name]) => !['date', 'x-request-id', 'x-response-time', 'traceparent', 'server-timing'].includes(name) && !name.startsWith('x-ratelimit') && !name.startsWith('ratelimit')))
  return { status: response.status, body: await response.text(), headers }
}

/** The payloads waiting for one job, oldest first; takes them off the queue. */
async function queued(name: string): Promise<Record<string, unknown>[]> {
  const rows = await db.selectFrom('jobs').selectAll().orderBy('id', 'asc').execute() as { id: number, payload: string }[]
  const mine = rows.filter(row => row.payload.includes(name))
  for (const row of mine)
    await db.deleteFrom('jobs').where('id', '=', row.id).execute()
  return mine.map((row) => {
    const parsed = JSON.parse(row.payload)
    return parsed.payload ?? parsed.data ?? parsed
  })
}
const run = (job: { handle?: unknown }, payload: unknown) => (job.handle as (payload: unknown) => Promise<unknown>).call(job, payload)

// 1. A new address and a known one get the same answer, as JSON and as a page.
for (const as of ['json', 'form'] as const) {
  const fresh = await visible(await signUp(`${as}-${newcomer}`, as))
  const known = await visible(await signUp(owner, as))
  assert.deepEqual(known, fresh, `the ${as} answer does not say whether the account exists`)
}
const answer = await signUp(newcomer, 'form')
assert.equal(answer.headers.get('location'), '/login?ok=check_email')
assert(!answer.headers.getSetCookie().some(value => value.startsWith(`${authCookieName()}=`)), 'nobody is signed in by signing up')
assert.equal((await signUp(newcomer, 'json')).status, 202)

// 2. Neither request waits for the mail: both leave one job behind.
assert.equal(sent.length, 0, 'nothing was mailed while the pages answered')
const jobs = await queued('SendSignUpEmail')
assert.equal(jobs.length, 6, 'every sign-up queues exactly one email')
assert.deepEqual(jobs.map(job => job.created), [true, false, true, false, true, false])

// 3. The account that was there is untouched: its password still works and the other does not.
assert.equal((await post('/api/auth/sign-in', { email: owner, password: ownPassword }, 'json')).status, 200)
assert.equal((await post('/api/auth/sign-in', { email: owner, password: 'a-guessers-password-9876' }, 'json')).status, 401)
assert.equal((await post('/api/auth/sign-in', { email: newcomer, password: 'a-guessers-password-9876' }, 'json')).status, 200)
const live = await db.selectFrom('oauth_access_tokens').where('revoked', '=', false).selectAll().execute()
assert.equal(live.length, 3, 'the sessions of the owner, the two sign-ins, and none left behind by a sign-up')

// 4. The inbox tells them apart. The owner hears of it once an hour, in the page's language.
await run(SendSignUpEmail, { email: newcomer, created: true, locale: 'en' })
assert.equal(sent.length, 1)
assert.match(sent[0]!.body, /\/api\/auth\/verify-email\/\d+\/[a-f0-9]{64}/)
await run(SendSignUpEmail, { email: owner, created: false, locale: 'de' })
await run(SendSignUpEmail, { email: owner, created: false, locale: 'de' })
assert.equal(sent.length, 2, 'one notice an hour')
assert.equal(sent[1]!.to, owner)
assert.match(sent[1]!.subject, /^Sie haben bereits ein Konto bei /)
assert.match(sent[1]!.body, /\/de\/login/)
assert.match(sent[1]!.body, /\/de\/forgot-password/)
assert(!sent[1]!.body.includes('verify-email'), 'and no link that confirms anything')
await run(SendSignUpEmail, { email: 'gone@example.test', created: false })
assert.equal(sent.length, 2, 'nothing for an address without an account')

// 5. The forgot-password form queues the same for both; only the account gets a link.
sent.length = 0
const unknown = await visible(await post('/api/auth/password/forgot', { email: 'nobody@example.test' }, 'json'))
const known = await visible(await post('/api/auth/password/forgot', { email: owner }, 'json', '/nl/forgot-password'))
assert.deepEqual(known, unknown)
assert.equal(sent.length, 0, 'the link is not mailed while the page answers')
const resets = await queued('SendPasswordResetLink')
assert.equal(resets.length, 2)
for (const payload of resets)
  await run(SendPasswordResetLink, payload)
assert.deepEqual(sent.map(message => message.to), [owner])
assert.match(sent[0]!.body, /\/nl\/reset-password\?token=/)

// 6. Somebody who had to create an account on the way to a page gets there after confirming the address.
const claimPage = '/farms/claim?farm=hof-example'
const headed = await visible(await post('/api/auth/sign-up', { name: 'Somebody', email: 'headed@example.test', password: 'a-guessers-password-9876', next: claimPage }, 'form')) as { headers: Record<string, string> }
const headedKnown = await visible(await post('/api/auth/sign-up', { name: 'Somebody', email: owner, password: 'a-guessers-password-9876', next: claimPage }, 'form'))
assert.deepEqual(headedKnown, headed, 'the same for an address that has an account')
assert.equal(headed.headers.location, `/login?ok=check_email&next=${encodeURIComponent(claimPage)}`)
assert.equal((await post('/api/auth/sign-up', { name: 'Somebody', email: 'headed@example.test', password: 'short', next: claimPage }, 'form')).headers.get('location'), `/register?e=weak&next=${encodeURIComponent(claimPage)}`)
const confirmBy = async (email: string) => {
  sent.length = 0
  await run(SendSignUpEmail, { email, created: true })
  const path = sent[0]!.body.match(/\/api\/auth\/verify-email\/\d+\/[a-f0-9]{64}/)![0]
  const response = await serverResponse(new Request(`${origin}${path}`, { headers: { Accept: 'text/html' } }))
  assert(response instanceof Response)
  return response.headers.get('location')
}
assert.equal(await confirmBy('headed@example.test'), `/login?ok=email_verified&next=${encodeURIComponent(claimPage)}`)
assert.equal(await confirmBy(newcomer), '/login?ok=email_verified', 'nobody else is sent anywhere')
await post('/api/auth/sign-up', { name: 'Somebody', email: 'lured@example.test', password: 'a-guessers-password-9876', next: 'https://elsewhere.example/' }, 'form')
assert.equal(await confirmBy('lured@example.test'), '/login?ok=email_verified', 'never to another site')

console.log(JSON.stringify({ oracle: 'sign-up' }))
