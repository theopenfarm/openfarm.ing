import assert from 'node:assert/strict'
import { database } from '@stacksjs/config'
import { mail, onMailSent } from '@stacksjs/email'
import { drainDeferredCallbacks, serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

interface Sent { subject: string, text: string, html: string, headers: Record<string, string> }
const sent = new Map<string, Sent[]>()
onMailSent(({ message }) => {
  for (const recipient of Array.isArray(message.to) ? message.to : [message.to]) {
    const address = typeof recipient === 'string' ? recipient : String(recipient?.address ?? '')
    const list = sent.get(address) ?? []
    list.push({ subject: String(message.subject ?? ''), text: String(message.text ?? ''), html: String(message.html ?? ''), headers: { ...(message as { headers?: Record<string, string> }).headers } })
    sent.set(address, list)
  }
})

/** Mail is sent after the response: wait for that work, then `address` has exactly `count` messages. */
async function mailFor(address: string, count: number): Promise<Sent> {
  assert(await drainDeferredCallbacks(15_000), 'the after-response work finished')
  const list = sent.get(address) ?? []
  assert.equal(list.length, count, `${address}: ${list.length} message(s), expected ${count}`)
  return list[count - 1]!
}

const origin = 'http://localhost'
const signups = [
  {
    email: 'english-farmer@example.test',
    pages: '',
    request: { subject: /^Confirm your .+ waitlist signup$/, heading: 'Confirm your email address', button: 'Confirm my address' },
    welcome: { subject: /^You are on the .+ waitlist$/, heading: 'You are on the early access waitlist', unsubscribe: '>Unsubscribe</a>' },
  },
  {
    email: 'german-farmer@example.test',
    pages: '/de',
    request: { subject: /^Bestätigen Sie Ihre Anmeldung zur Warteliste von .+$/, heading: 'Bestätigen Sie Ihre E-Mail-Adresse', button: 'Adresse bestätigen' },
    welcome: { subject: /^Sie stehen auf der Warteliste von .+$/, heading: 'Sie stehen auf der Warteliste für den frühen Zugang', unsubscribe: '>Abmelden</a>' },
  },
  {
    email: 'dutch-farmer@example.test',
    pages: '/nl',
    request: { subject: /^Bevestig uw aanmelding voor de wachtlijst van .+$/, heading: 'Bevestig uw e-mailadres', button: 'Mijn adres bevestigen' },
    welcome: { subject: /^U staat op de wachtlijst van .+$/, heading: 'U staat op de wachtlijst voor vroege toegang', unsubscribe: '>Afmelden</a>' },
  },
]

for (const signup of signups) {
  const response = await serverResponse(new Request(`${origin}/api/email/subscribe`, {
    method: 'POST',
    headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin, 'Referer': `${origin}${signup.pages}/pricing`, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ email: signup.email, source: 'footer', return: `${signup.pages}/pricing` }).toString(),
  }))
  assert(response instanceof Response)
  assert.equal(response.status, 303, signup.email)
  assert.equal(response.headers.get('location'), `${signup.pages}/subscribed`, `${signup.email}: lands on the page in its language`)
}

for (const signup of signups) {
  // 1. The signup is asked to confirm, in its language, with a link to the
  // confirm page in that language. It gets no welcome email yet.
  const request = await mailFor(signup.email, 1)
  const lang = signup.pages.slice(1) || 'en'
  assert.match(request.subject, signup.request.subject, signup.email)
  assert(request.html.includes(`<html lang="${lang}">`), `${signup.email}: document language`)
  for (const part of [signup.request.heading, signup.request.button])
    assert(request.html.includes(part) && request.text.includes(part), `${signup.email}: "${part}" in html and text`)
  assert(request.html.includes(signup.email), `${signup.email}: names the address it was sent for`)
  assert(!/unsubscribe|abmelden|afmelden/i.test(request.html), `${signup.email}: no unsubscribe link, the address is on no list yet`)
  const link = /href="([^"]*\/subscribe\/confirm\?token=[^"]+)"/.exec(request.html)?.[1]
  assert(link, `${signup.email}: confirmation link`)
  const confirmUrl = new URL(link.replaceAll('&amp;', '&'))
  assert.equal(confirmUrl.pathname, `${signup.pages}/subscribe/confirm`, `${signup.email}: confirm page in its language`)
  const token = confirmUrl.searchParams.get('token')
  assert(token, `${signup.email}: token`)
  if (signup.pages)
    assert(!request.html.includes(signups[0]!.request.heading), `${signup.email}: no English heading left`)

  // 2. Confirming from that page sends the welcome email, in the same language.
  const confirmed = await serverResponse(new Request(`${origin}/api/email/subscribe/confirm`, {
    method: 'POST',
    headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin, 'Referer': `${origin}${confirmUrl.pathname}`, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams({ token }).toString(),
  }))
  assert(confirmed instanceof Response)
  assert.equal(confirmed.status, 303, signup.email)
  assert.equal(confirmed.headers.get('location'), `${signup.pages}/subscribed?confirmed=1`, signup.email)

  const welcome = await mailFor(signup.email, 2)
  assert.match(welcome.subject, signup.welcome.subject, signup.email)
  assert(welcome.html.includes(`<html lang="${lang}">`), `${signup.email}: welcome document language`)
  assert(welcome.html.includes(signup.welcome.heading) && welcome.text.includes(signup.welcome.heading), `${signup.email}: heading in html and text`)
  assert(welcome.html.includes(signup.welcome.unsubscribe), `${signup.email}: unsubscribe label`)
  assert(welcome.html.includes(signup.email), `${signup.email}: names the address it was sent for`)
  // Pages link to the visitor's language, the unsubscribe page included; the
  // English-only build guides do not.
  for (const path of ['/field-report', '/features', '/contact', '/unsubscribe'])
    assert.match(welcome.html, new RegExp(`href="[^"]*[a-z]${signup.pages}${path}["?]`), `${signup.email}: ${path} in its language`)
  assert.match(welcome.html, /href="[^"]*[a-z]\/docs\/"/, `${signup.email}: build guides`)
  assert.match(welcome.headers['List-Unsubscribe'] ?? '', /^<https?:\/\/[^>]+\/api\/email\/unsubscribe\?token=[^>]+>$/, `${signup.email}: one-click unsubscribe header`)
  if (signup.pages)
    assert(!welcome.html.includes(signups[0]!.welcome.heading), `${signup.email}: no English heading left`)
}

console.log(JSON.stringify({ oracle: 'subscription-email-locale', locales: signups.length }))
