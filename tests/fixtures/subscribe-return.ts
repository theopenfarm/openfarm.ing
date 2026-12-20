import assert from 'node:assert/strict'
import { database } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const origin = 'http://localhost'

async function post(fields: Record<string, string>, referer = `${origin}/pricing`): Promise<string> {
  const response = await serverResponse(new Request(`${origin}/api/email/subscribe`, {
    method: 'POST',
    headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': origin, 'Referer': referer, 'Sec-Fetch-Site': 'same-origin' },
    body: new URLSearchParams(fields).toString(),
  }))
  assert(response instanceof Response)
  assert.equal(response.status, 303, JSON.stringify(fields))
  return response.headers.get('location') ?? ''
}

// A refusal from the footer goes back to the page the form was on.
assert.equal(await post({ email: 'not-an-address', source: 'footer', return: '/pricing' }), '/pricing?e=invalid&s=footer#subscribe-footer')
assert.equal(await post({ email: 'not-an-address', source: 'booked', return: '/booked' }, `${origin}/booked`), '/booked?e=invalid&s=booked#subscribe-booked')
// ...in the visitor's language.
assert.equal(await post({ email: 'not-an-address', source: 'footer', return: '/pricing' }, `${origin}/de/pricing`), '/de/pricing?e=invalid&s=footer#subscribe-footer')

// Anything but a plain same-site page path falls back to the homepage.
for (const hostile of ['//evil.example/x', 'https://evil.example/', '/api/email/subscribe', '/pricing?next=//evil', '/\\evil.example'])
  assert.equal(await post({ email: 'nope', source: 'footer', return: hostile }), '/?e=invalid&s=footer#subscribe-footer', hostile)
// A form name that is not a plain name cannot inject into the query or anchor.
assert.equal(await post({ email: 'nope', source: 'footer&e=x#y', return: '/pricing' }), '/pricing?e=invalid&s=footer#subscribe-footer')

// A good address still lands on the confirmation page (the tenth post: the
// endpoint allows ten a minute).
assert.equal(await post({ email: 'waitlist-farmer@example.test', source: 'footer', return: '/pricing' }), '/subscribed')

console.log(JSON.stringify({ oracle: 'subscribe-return', ownPage: true, localized: true, hostileFallsBack: true }))
