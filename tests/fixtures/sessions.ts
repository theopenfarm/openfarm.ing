import assert from 'node:assert/strict'
import { Auth, authCookieName, changePassword, register } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const origin = 'http://localhost'
const email = 'session-farmer@example.test'
const password = 'a-farmers-own-password-2468'
await register({ email, password, name: 'Session Farmer' })
const user = await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst()
const userId = Number(user!.id)

interface Answer { status: number, body: { token?: string, refresh_token?: string, expires_in?: number }, response: Response }

async function call(path: string, options: { body?: Record<string, string>, headers?: Record<string, string>, method?: string } = {}): Promise<Answer> {
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: options.method ?? 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', ...options.headers },
    body: options.method === 'GET' ? undefined : JSON.stringify(options.body ?? {}),
  }))
  assert(response instanceof Response)
  const body = String(response.headers.get('content-type')).includes('json') ? await response.clone().json() : {}
  return { status: response.status, body: body as Answer['body'], response }
}
const fromOurPage = { 'Origin': origin, 'Sec-Fetch-Site': 'same-origin' }
const signIn = (headers: Record<string, string> = {}, secret = password) => call('/api/auth/sign-in', { body: { email, password: secret }, headers })
const refresh = (token: string) => call('/api/auth/refresh', { body: { refresh_token: token } })
const works = async (token: string) => Boolean(await Auth.getUserFromToken(token))
const days = (seconds: number) => seconds / 86_400

// 1. A browser gets a cookie that outlasts the working day, and nothing to refresh.
const page = await signIn({ ...fromOurPage, Accept: 'text/html' })
assert.equal(page.status, 303)
const cookie = page.response.headers.getSetCookie().find(value => value.startsWith(`${authCookieName()}=`))!
assert.match(cookie, /HttpOnly/)
const maxAge = Number(cookie.match(/Max-Age=(\d+)/)![1])
assert(Math.abs(days(maxAge) - 14) < 0.01, `the cookie lasts two weeks, not ${days(maxAge)} days`)
const browserToken = decodeURIComponent(cookie.match(/=([^;]+)/)![1]!)
const row = await db.selectFrom('oauth_access_tokens').where('user_id', '=', userId).where('name', '=', 'browser-session').select(['id', 'expires_at']).executeTakeFirst()
assert(row, 'the browser session has its own token')
const left = new Date(`${String(row.expires_at).replace(' ', 'T').replace(/Z?$/, 'Z')}`).getTime() - Date.now()
assert(Math.abs(days(left / 1000) - 14) < 0.2, 'the token behind the cookie lasts as long as the cookie')
assert.equal((await db.selectFrom('oauth_refresh_tokens').where('access_token_id', '=', Number(row.id)).selectAll().execute()).length, 0, 'a browser is given no refresh token')
// It ends when nobody uses it for a week, whatever it had left.
const idle = decodeURIComponent((await signIn({ ...fromOurPage, Accept: 'text/html' })).response.headers.getSetCookie()[0]!.match(/=([^;]+)/)![1]!)
const idleRow = await db.selectFrom('oauth_access_tokens').where('user_id', '=', userId).select(['id']).orderBy('id', 'desc').executeTakeFirst()
const stamp = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 19).replace('T', ' ')
await db.updateTable('oauth_access_tokens').set({ created_at: stamp(6), updated_at: stamp(6) }).where('id', '=', Number(idleRow!.id)).execute()
assert.equal(await works(idle), true, 'six quiet days are fine')
await db.updateTable('oauth_access_tokens').set({ created_at: stamp(8), updated_at: stamp(8) }).where('id', '=', Number(idleRow!.id)).execute()
assert.equal(await works(idle), false, 'eight quiet days are not')

// 2. A native client gets an hour, no cookie, and a refresh token.
const native = await signIn()
assert.equal(native.status, 200)
assert.equal(native.response.headers.getSetCookie().length, 0, 'no cookie for a client that did not come from a page')
assert(Math.abs(native.body.expires_in! - 3600) < 5)
assert(native.body.refresh_token)

// 3. Each refresh token works once and replaces the access token.
const renewed = await refresh(native.body.refresh_token!)
assert.equal(renewed.status, 200)
assert(renewed.body.token && renewed.body.refresh_token && renewed.body.expires_in)
assert.notEqual(renewed.body.token, native.body.token)
assert.equal(await works(renewed.body.token!), true)
assert.equal(await works(native.body.token!), false, 'the old access token ends with the exchange')
assert.equal((await refresh('not-a-refresh-token')).status, 401)
assert.equal((await refresh('')).status, 422)
assert.equal((await refresh(browserToken)).status, 401, 'an access token cannot be refreshed')
const replay = await signIn()
await refresh(replay.body.refresh_token!)
assert.equal((await refresh(replay.body.refresh_token!)).status, 401, 'a used refresh token is refused')

// 4. Signing out ends the refresh token too.
const leaving = await signIn()
assert.equal((await call('/api/auth/sign-out', { headers: { Authorization: `Bearer ${leaving.body.token}` } })).status, 200)
assert.equal(await works(leaving.body.token!), false)
assert.equal((await refresh(leaving.body.refresh_token!)).status, 401)

// 5. "Sign out other sessions" keeps this browser and ends every other client.
const other = await signIn()
const revoked = await call('/api/account/sessions/revoke-others', { headers: { ...fromOurPage, Cookie: `${authCookieName()}=${browserToken}` } })
assert.equal(revoked.status, 200)
assert.equal(await works(browserToken), true)
assert.equal(await works(other.body.token!), false)
assert.equal((await refresh(other.body.refresh_token!)).status, 401)

// 6. A new password ends all of them.
const before = await signIn()
assert.equal((await changePassword(userId, password, 'another-long-password-9753')).success, true, 'the password changes')
assert.equal(await works(before.body.token!), false)
assert.equal(await works(browserToken), false)
assert.equal((await refresh(before.body.refresh_token!)).status, 401)

console.log(JSON.stringify({ oracle: 'sessions' }))
