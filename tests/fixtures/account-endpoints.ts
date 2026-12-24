import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { verifyFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { listCspViolationSummary } from '../../app/Support/security/holding-audit'
import { hashSecurityPin, setHoldingDuressPins } from '../../app/Support/security/resilience'
import { noteCredentialCheck } from '../../app/Support/step-up'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const origin = 'http://localhost'

async function farmer(email: string) {
  const user = await db.insertInto('users').values({ name: email, email, password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
  assert(user?.id)
  const session = await Auth.loginUsingId(Number(user.id))
  assert(session)
  return { id: Number(user.id), token: String(session.token), cookie: `${authCookieName()}=${String(session.token)}` }
}

async function send(path: string, cookie: string, body?: Record<string, unknown>, extra: Record<string, string> = {}): Promise<Response> {
  const headers: Record<string, string> = { 'Accept': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': cookie, ...extra }
  if (body)
    headers['Content-Type'] = 'application/json'
  const response = await serverResponse(new Request(`${origin}${path}`, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }))
  assert(response instanceof Response)
  return response
}

const owner = await farmer('owner@account.test')
const neighbour = await farmer('neighbour@account.test')
const farm = await db.insertInto('farms').values({ user_id: owner.id, name: 'Hilltop', slug: 'hilltop', region: 'Bavaria', segment: 'arable', hectares: 40 }).returningAll().executeTakeFirst()
const theirs = await db.insertInto('farms').values({ user_id: neighbour.id, name: 'Valley', slug: 'valley', region: 'Bavaria', segment: 'arable', hectares: 20 }).returningAll().executeTakeFirst()
assert(farm?.id && theirs?.id)
const farmId = Number(farm.id)
const theirFarmId = Number(theirs.id)

// 1. Farm profile: the owner edits their own holding, a known segment only, and
// cannot reach the neighbour's; a cross-site post is refused before anything.
const crossSite = await send('/api/account/farm', owner.cookie, { farm_id: farmId, name: 'Hijacked' }, { 'Origin': 'https://evil.example', 'Sec-Fetch-Site': 'cross-site' })
assert.equal(crossSite.status, 403, 'a cross-site profile post is refused')
const renamed = await send('/api/account/farm', owner.cookie, { farm_id: farmId, name: 'Hilltop Farm', segment: 'livestock', hectares: 41.26 })
assert.equal(renamed.status, 200)
const stored = await db.selectFrom('farms').select(['name', 'segment', 'hectares']).where('id', '=', farmId).executeTakeFirst()
assert.deepEqual({ ...stored, hectares: Number(stored?.hectares) }, { name: 'Hilltop Farm', segment: 'livestock', hectares: 41.3 })
assert.equal((await send('/api/account/farm', owner.cookie, { farm_id: farmId, segment: 'moon-base' })).status, 422, 'an unknown segment is refused')
// An area or name that cannot be right is refused, and never reported as saved.
const savedFarm = () => db.selectFrom('farms').select(['name', 'hectares']).where('id', '=', farmId).executeTakeFirst()
const formPost = (body: Record<string, unknown>) => send('/api/account/farm', owner.cookie, { farm_id: farmId, ...body }, { 'Accept': 'text/html', 'Sec-Fetch-Dest': 'document' })
for (const hectares of [1e15, -4, 'lots', 1_000_001])
  assert.equal((await send('/api/account/farm', owner.cookie, { farm_id: farmId, hectares })).status, 422, `${hectares} ha is refused`)
assert.match((await formPost({ hectares: '1e15' })).headers.get('location') ?? '', /e=farm_hectares/)
assert.match((await formPost({ name: 'H' })).headers.get('location') ?? '', /e=farm_name/)
assert.equal(Number((await savedFarm())?.hectares), 41.3)
assert.equal((await savedFarm())?.name, 'Hilltop Farm')
assert.match((await formPost({ hectares: '' })).headers.get('location') ?? '', /ok=farm_saved/)
assert.equal((await savedFarm())?.hectares, null, 'an area the farmer cleared is no longer recorded')
for (const hectares of [1e15, 0, 0.004, 'wide'])
  assert.equal((await send('/api/dashboard/fields', owner.cookie, { farm_id: farmId, name: 'North', crop: 'Barley', hectares })).status, 422, `a field of ${hectares} ha is refused`)
const field = await send('/api/dashboard/fields', owner.cookie, { farm_id: farmId, name: 'North', crop: 'Barley', hectares: 12.346 })
assert.equal(field.status, 201)
const northId = (await field.json() as { data: { id: number, hectares: number } }).data
assert.equal(northId.hectares, 12.35, 'the area answered is the area stored')
assert.equal((await send(`/api/dashboard/fields/${northId.id}`, owner.cookie, { hectares: 1e15 })).status, 422)
assert.equal(Number((await db.selectFrom('fields').select(['hectares']).where('id', '=', northId.id).executeTakeFirst())?.hectares), 12.35)

// A booking check covers every slot sent, or answers nothing.
const slot = { bookingId: 'b1', assetSerial: 'OF-1', farmId, farmName: 'Hilltop', startsAt: '2026-06-16T06:00:00Z', endsAt: '2026-06-16T08:00:00Z' }
assert.equal((await send('/api/fleet/conflicts', owner.cookie, {})).status, 422, 'no slots, no all-clear')
assert.equal((await send('/api/fleet/conflicts', owner.cookie, { slots: [slot, { ...slot, bookingId: 'b2', startsAt: 'soon' }] })).status, 422)
assert.equal((await send('/api/fleet/conflicts', owner.cookie, { slots: Array.from({ length: 201 }, () => slot) })).status, 422)
assert.equal((await send('/api/fleet/conflicts', owner.cookie, { slots: [slot] })).status, 200)
assert.equal((await send('/api/fleet/conflicts', owner.cookie, { slots: [slot, { ...slot, bookingId: 'b2' }] })).status, 409)

// A browser's CSP report has a content type of its own, and is still read.
const report = (body: unknown) => serverResponse(new Request(`${origin}/api/security/csp-report`, { method: 'POST', headers: { 'Content-Type': 'application/csp-report' }, body: JSON.stringify(body) }))
assert.equal((await report({ 'csp-report': { 'effective-directive': 'font-src', 'blocked-uri': 'https://fonts.example/a.woff' } }))?.status, 202)
assert.deepEqual(listCspViolationSummary().map(b => [b.effectiveDirective, b.blockedUri]), [['font-src', 'https://fonts.example/a.woff']])
assert.equal((await send('/api/account/farm', owner.cookie, { farm_id: theirFarmId, name: 'Taken' })).status, 403, 'another account\'s holding is out of scope')
assert.equal((await db.selectFrom('farms').select(['name']).where('id', '=', theirFarmId).executeTakeFirst())?.name, 'Valley')

// 2. API keys: created with a lifetime of 1 to 365 days, rotated, revoked, and
// confined to the holding that issued them.
const unconfirmed = await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, label: 'FMIS', scopes: 'fmis:read', expires_days: 30 })
assert.equal(unconfirmed.status, 403, 'a new key asks who is at the keyboard')
assert.equal(((await unconfirmed.json()) as { code?: string }).code, 'step_up_required')
noteCredentialCheck(owner.token, owner.id)
assert.equal((await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, expires_days: 0 })).status, 422, 'a key that expires at once is refused')
assert.equal((await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, op: 'explode' })).status, 422, 'an unknown operation is refused')
const created = await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, label: 'FMIS', scopes: 'fmis:read', expires_days: 30 })
assert.equal(created.status, 201)
const key = await created.json() as { plaintext: string, key: { id: string, tokenHash?: string } }
assert(!('tokenHash' in key.key) || key.key.tokenHash === undefined, 'the stored hash is not handed out')
assert.deepEqual(verifyFarmApiKey(key.plaintext, 'fmis:read').farmId, farmId, 'the new key works for its holding')
assert.equal(verifyFarmApiKey(key.plaintext, 'security:read').valid, false, 'and only within its scopes')
const rotated = await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, op: 'rotate', key_id: key.key.id })
assert.equal(rotated.status, 200)
const next = await rotated.json() as { plaintext: string }
assert.notEqual(next.plaintext, key.plaintext)
assert.equal(verifyFarmApiKey(next.plaintext, 'fmis:read').valid, true, 'the rotated key works')
assert.equal((await send('/api/account/api-keys', neighbour.cookie, { farm_id: farmId, op: 'revoke', key_id: key.key.id })).status, 403, 'a neighbour cannot revoke it')
assert.equal((await send('/api/account/api-keys', neighbour.cookie, { farm_id: theirFarmId, op: 'revoke', key_id: key.key.id })).status, 404, 'nor reach it through their own holding')
assert.equal((await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, op: 'revoke', key_id: key.key.id })).status, 200)
assert.equal(verifyFarmApiKey(next.plaintext, 'fmis:read').valid, false, 'a revoked key no longer works')
assert.equal((await send('/api/account/api-keys', owner.cookie, { farm_id: farmId, op: 'revoke', key_id: key.key.id })).status, 404, 'revoking twice finds nothing')

// 3. The erasure preview says what deleting the account would keep; with no
// statutory records or held evidence, nothing.
const preview = await send('/api/account/gdpr-erasure', owner.cookie, {})
assert.equal(preview.status, 200)
const receipt = (await preview.json() as { data: { canDeleteImmediately: boolean } }).data
assert.equal(receipt.canDeleteImmediately, true)

// 4. Signing out other devices keeps this one and ends the rest.
const other = await Auth.loginUsingId(owner.id)
assert(other)
const otherCookie = `${authCookieName()}=${String(other.token)}`
assert.equal((await send('/api/account/security-audit', otherCookie)).status, 200, 'the second device is signed in')
const revoked = await send('/api/account/sessions/revoke-others', owner.cookie, {})
assert.equal(revoked.status, 200)
assert.equal((await revoked.json() as { data: { revokedCount: number } }).data.revokedCount, 1)
assert.equal((await send('/api/account/security-audit', otherCookie)).status, 401, 'the other device is signed out')
assert.equal((await send('/api/account/security-audit', owner.cookie)).status, 200, 'this one is not')

// 5. The disarm keypad: the real and the duress PIN answer alike and both
// disarm; the duress PIN also raises an incident under legal hold. Five wrong
// PINs lock the keypad, the right one included.
assert.equal((await send('/api/security/duress-check', owner.cookie, { farm_id: farmId, pin: '2468' })).status, 412, 'no PIN configured yet')
setHoldingDuressPins(farmId, { primaryHash: hashSecurityPin('2468'), duressHash: hashSecurityPin('1357') })
const disarm = await send('/api/security/duress-check', owner.cookie, { farm_id: farmId, pin: '2468' })
const duress = await send('/api/security/duress-check', owner.cookie, { farm_id: farmId, pin: '1357' })
assert.deepEqual([disarm.status, await disarm.json()], [200, { ok: true, disarmed: true }])
assert.deepEqual([duress.status, await duress.json()], [200, { ok: true, disarmed: true }], 'the duress PIN answers exactly as the real one')
assert.equal((await db.selectFrom('perimeter_zones').select(['security_mode']).where('farm_id', '=', farmId).where('superseded_by_id', 'is', null).executeTakeFirst())?.security_mode, 'working_day', 'both disarm the holding')
let held: { legal_hold: unknown } | undefined
for (const deadline = Date.now() + 5_000; !held && Date.now() < deadline;) {
  held = await db.selectFrom('security_incidents').select(['legal_hold']).where('farm_id', '=', farmId).where('subject', '=', 'silent_duress_disarm').executeTakeFirst()
  if (!held)
    await new Promise(resolve => setTimeout(resolve, 25))
}
assert.equal(Number(held?.legal_hold), 1, 'the duress PIN raises an incident under legal hold')
assert.equal((await send('/api/security/duress-check', neighbour.cookie, { farm_id: farmId, pin: '2468' })).status, 403, 'another account cannot use this keypad')
const wrong = []
for (let i = 0; i < 5; i++)
  wrong.push((await send('/api/security/duress-check', owner.cookie, { farm_id: farmId, pin: '0000' })).status)
assert.deepEqual(wrong, [403, 403, 403, 403, 429], 'the fifth wrong PIN locks the keypad')
assert.equal((await send('/api/security/duress-check', owner.cookie, { farm_id: farmId, pin: '2468' })).status, 429, 'and the right PIN waits out the lock')

console.log(JSON.stringify({ oracle: 'account-endpoints', profile: true, apiKeys: true, erasure: true, sessions: true, duress: true }))
