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

async function get(path: string): Promise<Response> {
  const response = await serverResponse(new Request(`${origin}${path}`, { headers: { Accept: 'application/json' } }))
  assert(response instanceof Response)
  return response
}

function csrfCookie(response: Response): string | undefined {
  return response.headers.getSetCookie().find(value => value.startsWith('X-CSRF-Token='))
}

// The catalog is the same for everyone and the edge keeps it, so it must not
// carry a per-visitor cookie.
for (const path of ['/api/features', '/api/use-cases', '/api/features/intruder-detection']) {
  const response = await get(path)
  assert.equal(response.status, 200, path)
  assert.match(response.headers.get('cache-control') ?? '', /^public, .*s-maxage=3600/, path)
  assert.equal(csrfCookie(response), undefined, `${path} sets no CSRF cookie`)
}

// The cookie comes from its own endpoint, privately.
const prime = await get('/api/csrf')
assert.equal(prime.status, 204)
assert.equal(prime.headers.get('cache-control'), 'private, no-store')
const cookie = csrfCookie(prime)
assert(cookie, '/api/csrf sets the CSRF cookie')
const token = cookie.split(';')[0]!.slice('X-CSRF-Token='.length)
assert.match(token, /^[0-9a-f]{32,}$/)

// A client that already holds the cookie is not handed another.
const again = await serverResponse(new Request(`${origin}/api/csrf`, { headers: { Accept: 'application/json', Cookie: `X-CSRF-Token=${token}` } }))
assert(again instanceof Response)
assert.equal(csrfCookie(again), undefined)

// That token gets an unsafe request past the CSRF check: without it the
// planning preview refuses on CSRF, with it the refusal is for the missing session.
async function preview(withToken: boolean): Promise<Response> {
  const headers = new Headers({ 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin' })
  if (withToken) {
    headers.set('Cookie', `X-CSRF-Token=${token}`)
    headers.set('X-CSRF-Token', token)
  }
  const response = await serverResponse(new Request(`${origin}/api/agriculture/planning-preview`, { method: 'POST', headers, body: '{}' }))
  assert(response instanceof Response)
  return response
}
const refused = await preview(false)
const admitted = await preview(true)
assert.equal(refused.status, 403)
assert.match(await refused.text(), /CSRF token mismatch/)
assert.equal(admitted.status, 401)
assert.match(await admitted.text(), /farmer-session-required/)

console.log(JSON.stringify({ oracle: 'csrf-prime', catalogShared: true, primeSeeds: true, refused: refused.status, admitted: admitted.status }))
