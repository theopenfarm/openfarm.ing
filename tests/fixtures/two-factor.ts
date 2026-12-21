import assert from 'node:assert/strict'
import { Auth, authCookieName, generateTwoFactorSecret, generateTwoFactorToken, stashPendingTwoFactorSecret } from '@stacksjs/auth'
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
const email = 'two-factor-farmer@example.test'
const password = 'a-farmers-own-password-2468'

async function post(path: string, body: Record<string, string>, options: { cookie?: string, as?: 'json' | 'form' } = {}): Promise<Response> {
  const as = options.as ?? 'json'
  const headers = new Headers({ 'Accept': as === 'json' ? 'application/json' : 'text/html', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin' })
  headers.set('Content-Type', as === 'json' ? 'application/json' : 'application/x-www-form-urlencoded')
  if (options.cookie)
    headers.set('Cookie', options.cookie)
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method: 'POST',
    headers,
    body: as === 'json' ? JSON.stringify(body) : new URLSearchParams(body).toString(),
  }))
  assert(response instanceof Response)
  return response
}

const signUp = await post('/api/auth/sign-up', { name: 'Two Factor Farmer', email, password })
assert.equal(signUp.status, 201, 'sign-up succeeds')
const user = await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst()
assert(user?.id)
const userId = Number(user.id)

// Two signed-in devices: this one turns two-factor sign-in on, the other is signed out.
const here = await Auth.loginUsingId(userId)
const elsewhere = await Auth.loginUsingId(userId)
assert(here && elsewhere)
const cookie = `${authCookieName()}=${here.token}`

const secret = generateTwoFactorSecret()
await stashPendingTwoFactorSecret(userId, secret, 900)

// 1. Without the account's password nothing is bound, and the scanned QR still works.
const noPassword = await post('/api/auth/two-factor/enable', { code: await generateTwoFactorToken(secret) }, { cookie })
assert.equal(noPassword.status, 401, 'enabling needs the current password')
const wrongPassword = await post('/api/auth/two-factor/enable', { code: await generateTwoFactorToken(secret), password: 'not-the-password-0000' }, { cookie })
assert.equal(wrongPassword.status, 401, 'a wrong password is refused')

// 2. A mistyped code keeps the pending setup, so the same QR can be retried.
const mistyped = await post('/api/auth/two-factor/enable', { code: '000000', password }, { cookie })
assert.equal(mistyped.status, 422, 'a wrong code is refused')
const pending = await db.selectFrom('two_factor_pending_secrets').select(['user_id']).where('user_id', '=', userId).executeTakeFirst()
assert(pending, 'the scanned secret is still waiting after a mistyped code')

// 3. The right code turns it on, answers recovery codes once, and signs the other device out.
const enabled = await post('/api/auth/two-factor/enable', { code: await generateTwoFactorToken(secret), password }, { cookie })
assert.equal(enabled.status, 200, 'the right code and password turn two-factor sign-in on')
const { recoveryCodes } = await enabled.json() as { recoveryCodes: string[] }
assert.equal(recoveryCodes.length, 10, 'ten recovery codes are issued')
assert.equal(await Auth.validateToken(String(here.token)), true, 'this device stays signed in')
assert.equal(await Auth.validateToken(String(elsewhere.token)), false, 'the other device is signed out')

// 4. Sign-in now asks for the second factor and keeps where it was headed.
const challenged = await post('/api/auth/sign-in', { email, password, next: '/dashboard/fields' }, { as: 'form' })
assert.equal(challenged.status, 303)
assert.match(challenged.headers.get('location') ?? '', /\/login\?e=2fa&next=%2Fdashboard%2Ffields$/, 'the code prompt carries next')
const challengeCookie = (challenged.headers.get('set-cookie') ?? '').match(/of_2fa_challenge=([^;]+)/)?.[1]
assert(challengeCookie, 'the challenge rides in its cookie')
const challenge = `of_2fa_challenge=${challengeCookie}`

const wrongCode = await post('/api/auth/two-factor', { code: '000000', next: '/dashboard/fields' }, { cookie: challenge, as: 'form' })
assert.equal(wrongCode.status, 303)
assert.match(wrongCode.headers.get('location') ?? '', /\/login\?e=2fa_invalid&next=%2Fdashboard%2Ffields$/, 'a wrong code says so and keeps next')

// 5. A recovery code completes sign-in once, and lands on the page that asked.
const recovered = await post('/api/auth/two-factor', { code: recoveryCodes[0]!, next: '/dashboard/fields' }, { cookie: challenge, as: 'form' })
assert.equal(recovered.status, 303)
assert.match(recovered.headers.get('location') ?? '', /\/dashboard\/fields$/, 'a recovery code signs in and goes where sign-in was headed')
const used = await db.selectFrom('two_factor_recovery_codes').select(['code_hash']).where('user_id', '=', userId).execute()
assert.equal(used.length, 9, 'the recovery code is spent')

console.log(JSON.stringify({ oracle: 'two-factor' }))
