import assert from 'node:assert/strict'
import { database } from '@stacksjs/config'
import { mail, onMailSent } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const sent = new Map<string, { subject: string, text: string, html: string, headers: Record<string, string> }>()
onMailSent(({ message }) => {
  for (const recipient of Array.isArray(message.to) ? message.to : [message.to])
    sent.set(typeof recipient === 'string' ? recipient : String(recipient?.address ?? ''), { subject: String(message.subject ?? ''), text: String(message.text ?? ''), html: String(message.html ?? ''), headers: { ...(message as { headers?: Record<string, string> }).headers } })
})

const origin = 'http://localhost'
const signups = [
  { email: 'english-farmer@example.test', page: '/pricing', subject: /^You are on the .+ waitlist$/, heading: 'You are on the early access waitlist', unsubscribe: '>Unsubscribe</a>', pages: '' },
  { email: 'german-farmer@example.test', page: '/de/pricing', subject: /^Sie stehen auf der Warteliste von .+$/, heading: 'Sie stehen auf der Warteliste für den frühen Zugang', unsubscribe: '>Abmelden</a>', pages: '/de' },
  { email: 'dutch-farmer@example.test', page: '/nl/pricing', subject: /^U staat op de wachtlijst van .+$/, heading: 'U staat op de wachtlijst voor vroege toegang', unsubscribe: '>Afmelden</a>', pages: '/nl' },
]

for (const signup of signups) {
  const response = await serverResponse(new Request(`${origin}/api/email/subscribe`, {
    method: 'POST',
    headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin, 'Referer': `${origin}${signup.page}`, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ email: signup.email, source: 'footer', return: signup.page }).toString(),
  }))
  assert(response instanceof Response)
  assert.equal(response.status, 303, signup.email)
}

// The confirmation is sent after the response, so wait for all three.
for (let waited = 0; sent.size < signups.length && waited < 15_000; waited += 50)
  await Bun.sleep(50)
assert.equal(sent.size, signups.length, `confirmations sent: ${[...sent.keys()].join(', ')}`)

for (const signup of signups) {
  const message = sent.get(signup.email)
  assert(message, signup.email)
  assert.match(message.subject, signup.subject, signup.email)
  assert(message.html.includes(`<html lang="${signup.pages.slice(1) || 'en'}">`), `${signup.email}: document language`)
  assert(message.html.includes(signup.heading) && message.text.includes(signup.heading), `${signup.email}: heading in html and text`)
  assert(message.html.includes(signup.unsubscribe), `${signup.email}: unsubscribe label`)
  assert(message.html.includes(signup.email), `${signup.email}: names the address it was sent for`)
  // Pages link to the visitor's language, the unsubscribe page included; the
  // English-only build guides do not.
  for (const path of ['/field-report', '/features', '/contact', '/unsubscribe'])
    assert.match(message.html, new RegExp(`href="[^"]*[a-z]${signup.pages}${path}["?]`), `${signup.email}: ${path} in its language`)
  assert.match(message.html, /href="[^"]*[a-z]\/docs\/"/, `${signup.email}: build guides`)
  assert.match(message.headers['List-Unsubscribe'] ?? '', /^<https?:\/\/[^>]+\/api\/email\/unsubscribe\?token=[^>]+>$/, `${signup.email}: one-click unsubscribe header`)
  if (signup.pages)
    assert(!message.html.includes(signups[0]!.heading), `${signup.email}: no English heading left`)
}

console.log(JSON.stringify({ oracle: 'subscription-email-locale', locales: signups.length }))
