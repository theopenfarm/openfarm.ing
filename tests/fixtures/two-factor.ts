import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { resolve } from 'node:path'
import { Auth, authCookieName, generateTwoFactorSecret, generateTwoFactorToken, getTwoFactorState, RateLimiter, remainingTwoFactorRecoveryCodes, stashPendingTwoFactorSecret } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { resetRateLimiters, serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { renderTemplate } from '@stacksjs/stx/render'
import { configureOperationalStorePath, opsKvTake } from '../../app/Support/sqlite-kv'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
// As in production, lockouts and codes waiting to be shown share the database file.
configureOperationalStorePath(privateDatabase)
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

/** A page as this device sees it. */
async function render(page: string): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  scope.requestContext = { url: () => `${origin}/${page}`, cookie: (name: string) => name === authCookieName() ? String(here!.token) : null }
  scope.__stxServeContext = { locale: 'en' }
  return await renderTemplate(resolve(`resources/views/${page}.stx`), {
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
}

const signUp = await post('/api/auth/sign-up', { name: 'Two Factor Farmer', email, password })
assert.equal(signUp.status, 202, 'sign-up succeeds')
const user = await db.selectFrom('users').select(['id']).where('email', '=', email).executeTakeFirst()
assert(user?.id)
const userId = Number(user.id)

// Two signed-in devices: this one turns two-factor sign-in on, the other is signed out.
let here = await Auth.loginUsingId(userId)
const elsewhere = await Auth.loginUsingId(userId)
assert(here && elsewhere)
let cookie = `${authCookieName()}=${here.token}`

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

// 6. New recovery codes replace the old ones, and need a current code themselves.
const codesPath = '/api/auth/two-factor/recovery-codes'
const settings = async (path: string, body: Record<string, string>) => {
  const response = await post(path, body, { cookie })
  return { status: response.status, retryAfter: Number(response.headers.get('retry-after') ?? 0), body: await response.json() as { recoveryCodes?: string[] } }
}
assert.equal((await settings(codesPath, { code: 'not a code' })).status, 422)
assert.equal((await settings(codesPath, { code: recoveryCodes[0]! })).status, 422, 'a spent recovery code is refused')
const replaced = await settings(codesPath, { code: recoveryCodes[1]! })
assert.equal(replaced.status, 200, 'an unused recovery code makes new ones')
const fresh = replaced.body.recoveryCodes!
assert.equal(fresh.length, 10)
assert.equal(await remainingTwoFactorRecoveryCodes(userId), 10)
assert.equal((await settings(codesPath, { code: recoveryCodes[2]! })).status, 422, 'the old codes stopped working')
// A browser is taken to the page that shows them once.
const shown = await post(codesPath, { code: fresh[0]! }, { cookie, as: 'form' })
assert.match(shown.headers.get('location') ?? '', /\/two-factor\/setup\?ok=codes$/)
const revealed = opsKvTake<string[]>('two_factor_recovery_reveal', `${userId}:codes`)!
assert.equal(revealed.length, 10)

// 7. During a lockout the right answer is not called wrong: the person is told to wait.
for (let i = 0; i < 4; i++)
  assert.equal((await settings('/api/auth/two-factor/disable', { code: revealed[0]!, password: 'wrong-password-0000' })).status, 401)
assert.equal((await settings('/api/auth/two-factor/disable', { code: revealed[0]!, password: 'wrong-password-0000' })).status, 429, 'the fifth wrong password locks')
const locked = await settings('/api/auth/two-factor/disable', { code: revealed[0]!, password })
assert.equal(locked.status, 429, 'the right password during a lockout is a wait, not a mistake')
assert(locked.retryAfter > 800 && locked.retryAfter <= 900, `Retry-After says how long: ${locked.retryAfter}`)
const lockedPage = await post('/api/auth/two-factor/disable', { code: revealed[0]!, password }, { cookie, as: 'form' })
assert.match(lockedPage.headers.get('location') ?? '', /\/two-factor\/setup\?e=locked$/)
assert.equal(await remainingTwoFactorRecoveryCodes(userId), 10, 'no recovery code was spent on it')
await RateLimiter.resetAttempts(`confirm-password:${userId}`)

// 8. An accepted code is spent, once. When the step after it fails, the same
// step on the same session can be tried again without another code.
const store = new Database(privateDatabase, { readwrite: true })
store.exec('PRAGMA busy_timeout = 5000')
/** Make every write of this kind fail while `work` runs. */
async function broken<T>(write: string, work: () => Promise<T>): Promise<T> {
  store.exec(`CREATE TRIGGER fixture_broken BEFORE ${write} BEGIN SELECT RAISE(ABORT, 'fixture: the store refused this write'); END`)
  try {
    return await work()
  }
  finally {
    store.exec('DROP TRIGGER fixture_broken')
  }
}
const left = () => remainingTwoFactorRecoveryCodes(userId)
const disablePath = '/api/auth/two-factor/disable'

// Replacing the recovery codes.
assert.equal((await broken('INSERT ON two_factor_recovery_codes', () => settings(codesPath, { code: revealed[0]! }))).status, 503)
assert.equal(await left(), 9, 'the code is spent and the others are untouched')
assert.equal((await settings(disablePath, { password })).status, 422, 'the check does not stand for another action')
const secondTry = await settings(codesPath, {})
assert.equal(secondTry.status, 200, 'the retry needs no new code')
assert.equal(await left(), 10)
assert.equal((await settings(codesPath, {})).status, 422, 'and it works once')
const codes = secondTry.body.recoveryCodes!

// Signing in.
const challengeNow = async () => {
  const response = await post('/api/auth/sign-in', { email, password }, { as: 'form' })
  return `of_2fa_challenge=${(response.headers.get('set-cookie') ?? '').match(/of_2fa_challenge=([^;]+)/)![1]}`
}
let challengeOf = await challengeNow()
const signIn = async (code: string | null) => (await post('/api/auth/two-factor', code === null ? {} : { code }, { cookie: challengeOf, as: 'form' })).headers.get('location')
assert.match((await broken('INSERT ON oauth_access_tokens', () => signIn(codes[0]!)))!, /\/login\?e=2fa_retry$/)
assert.equal(await left(), 9)
// A newer sign-in takes the place of the one waiting for its code, and needs a code of its own.
challengeOf = await challengeNow()
assert.match((await signIn(null))!, /\/login\?e=2fa_invalid$/, 'another sign-in still needs its own code')
assert.match((await broken('INSERT ON oauth_access_tokens', () => signIn(codes[3]!)))!, /\/login\?e=2fa_retry$/)
assert.match((await broken('DELETE ON two_factor_challenges', () => signIn(null)))!, /\/login\?e=2fa_retry$/, 'a challenge that cannot be used up signs nobody in')
assert.match((await signIn(null))!, /\/dashboard$/)
assert.match((await signIn(null))!, /\/login\?e=2fa_expired$/, 'the challenge itself works once')
assert.equal(await left(), 8)

// Turning it off, as someone who lost the phone does. The password is still asked for.
// The lockout above used up most of this minute's requests to turn it off.
resetRateLimiters()
assert.equal((await broken('UPDATE ON users', () => settings(disablePath, { code: codes[1]!, password }))).status, 503)
assert.equal((await getTwoFactorState(userId)).enabled, true)
assert.equal(await left(), 7)
const elsewhereAgain = `${authCookieName()}=${(await Auth.loginUsingId(userId))!.token}`
assert.equal((await post(disablePath, { password }, { cookie: elsewhereAgain })).status, 422, 'another session cannot use it')
assert.equal((await settings(disablePath, { password: 'wrong-password-0000' })).status, 401)
const setupPage = await render('two-factor/setup')
assert(setupPage.includes('{t:auth.codeAccepted}'), 'the page says no new code is needed')
assert.equal(setupPage.match(/name="code"/g)?.length, 1, 'and asks for one only to replace the recovery codes')
// Five minutes later it no longer stands, and a new code does.
store.run('UPDATE operational_kv_store SET expires_at_ms = 1 WHERE namespace = ?', ['auth:step_up'])
assert.equal((await settings(disablePath, { password })).status, 422, 'the check has lapsed')
assert.equal((await broken('UPDATE ON users', () => settings(disablePath, { code: codes[2]!, password }))).status, 503)
assert.equal((await settings(disablePath, { code: codes[2]!, password })).status, 200, 'sending the spent code again is fine too')
assert.equal((await getTwoFactorState(userId)).enabled, false)

// 8b. Somebody who got in with their last recovery code can still take two-factor sign-in off.
const lastSecret = generateTwoFactorSecret()
await stashPendingTwoFactorSecret(userId, lastSecret, 900)
const lastCodes = (await settings('/api/auth/two-factor/enable', { code: await generateTwoFactorToken(lastSecret), password })).body.recoveryCodes!
resetRateLimiters()
challengeOf = await challengeNow()
assert.match((await signIn(lastCodes[0]!))!, /\/dashboard$/, 'with codes left they go where they were headed')
store.run('DELETE FROM two_factor_recovery_codes WHERE user_id = ? AND code_hash <> (SELECT MIN(code_hash) FROM two_factor_recovery_codes WHERE user_id = ?)', [userId, userId])
assert.equal(await left(), 1)
let stranded = ''
for (const code of lastCodes.slice(1)) {
  challengeOf = await challengeNow()
  const response = await post('/api/auth/two-factor', { code }, { cookie: challengeOf, as: 'form' })
  if (!/2fa_invalid/.test(response.headers.get('location') ?? '')) {
    assert.match(response.headers.get('location')!, /\/two-factor\/setup\?e=last_code$/)
    stranded = response.headers.getSetCookie().find(line => line.startsWith(`${authCookieName()}=`))!.split(';')[0]!
    break
  }
  resetRateLimiters()
  await RateLimiter.resetAttempts(`2fa:${userId}`)
}
assert(stranded, 'the last code signs in')
assert.equal((await post(disablePath, { password }, { cookie })).status, 422, 'another session still needs a code')
assert.equal((await post(disablePath, { password }, { cookie: stranded })).status, 200)
assert.equal((await getTwoFactorState(userId)).enabled, false)
await RateLimiter.resetAttempts(`2fa:${userId}`)
resetRateLimiters()
// That signed the first device out, so it signs in again.
here = await Auth.loginUsingId(userId)
cookie = `${authCookieName()}=${here!.token}`

// 9. The same holds for deleting the account: a recovery code will do, and a lockout says so.
const secondSecret = generateTwoFactorSecret()
await stashPendingTwoFactorSecret(userId, secondSecret, 900)
const again = await settings('/api/auth/two-factor/enable', { code: await generateTwoFactorToken(secondSecret), password })
assert.equal(again.status, 200)
const remove = async (code: string, as: 'json' | 'form' = 'json') => post('/api/account/delete', { confirm: 'delete', code, _token: 'fixture-csrf' }, { cookie: `${cookie}; X-CSRF-Token=fixture-csrf`, as })
for (let i = 0; i < 4; i++)
  assert.equal((await remove('000000')).status, 401)
assert.equal((await remove('000000')).status, 429)
const lockedDelete = await remove(again.body.recoveryCodes![0]!)
assert.equal(lockedDelete.status, 429)
assert(Number(lockedDelete.headers.get('retry-after')) > 800)
assert.match((await remove(again.body.recoveryCodes![0]!, 'form')).headers.get('location') ?? '', /\/account\?e=delete_locked#delete-account$/)
await RateLimiter.resetAttempts(`2fa:${userId}`)
assert.equal((await broken('UPDATE ON users', () => remove(again.body.recoveryCodes![0]!))).status, 503, 'the deletion fails')
assert.equal(await left(), 9, 'the recovery code is spent')
assert((await render('account')).includes('{t:auth.codeAccepted}'), 'the account page says no new code is needed')
assert.equal((await remove('')).status, 200, 'the retry confirms the deletion without another')

console.log(JSON.stringify({ oracle: 'two-factor' }))
