import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { serverResponse } from '@stacksjs/router'
import { authCookieName } from '@stacksjs/auth'
import { API_KEY_SCOPES, createFarmApiKey, listFarmApiKeys, revokeFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { fillPlaceholders, formatDay, translationsFor } from '../../app/Support/translations'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const DAY = 86_400_000
const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }])
noteCredentialCheck(owner.token, owner.id)
const page = () => renderPage('dashboard/integrations', { token: owner.token })

// Every scope is offered by name, none is ticked for the farmer.
const form = await page()
for (const scope of API_KEY_SCOPES)
  assert(new RegExp(`type="checkbox" name="scopes" value="${scope}"(?![^>]*checked)`).test(form), `${scope} is a choice, not ticked`)

// The ticked boxes are the key's scopes, and the chosen lifetime its end.
const body = new FormData()
for (const [name, value] of [['farm_id', String(farm.id)], ['op', 'create'], ['label', 'North dock'], ['scopes', 'edge:ingest'], ['scopes', 'fleet:read'], ['expires_days', '30']])
  body.append(name!, value!)
const created = await serverResponse(new Request('http://localhost/api/account/api-keys', { method: 'POST', headers: { 'Accept': 'application/json', 'Origin': 'http://localhost', 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${owner.token}` }, body }))
assert.equal(created?.status, 201)
const [key] = listFarmApiKeys(farm.id)
assert.deepEqual(key!.scopes, ['edge:ingest', 'fleet:read'])
assert.equal(Math.round((Date.parse(key!.expiresAt!) - Date.now()) / DAY), 30)

// Nothing ticked is refused, never given a default.
assert.equal((await submit('/api/account/api-keys', { farm_id: farm.id, op: 'create', label: 'Nothing ticked' }, { token: owner.token, json: true })).status, 422)
assert.equal(listFarmApiKeys(farm.id).length, 1)

// A key running out is announced before it does; one that has says so and cannot be rotated back to life.
assert(!(await page()).includes('North dock.'), 'a month away is no news')
const copy = translationsFor('en').integrationsConsole
const make = (label: string, daysAgo: number, days: number) => createFarmApiKey({ farmId: farm.id, userId: owner.id, label, scopes: ['fmis:read'], expiresInDays: days, now: new Date(Date.now() - daysAgo * DAY) }).record
const soon = make('Silo probe', 85, 90)
const gone = make('Old barn', 40, 30)
const revoked = make('Lost phone', 85, 90)
revokeFarmApiKey(farm.id, revoked.id)
const html = await page()
assert(html.includes(fillPlaceholders(copy.keysEndingOne, { count: 1, names: 'Silo probe' })), 'the banner names the key that is about to stop')
assert(html.includes(fillPlaceholders(copy.keyExpiresOn, { date: formatDay(soon.expiresAt, 'en') })))
assert(html.includes(fillPlaceholders(copy.keyExpiredOn, { date: formatDay(gone.expiresAt, 'en') })))
const row = html.match(/<li[^>]*>(?:(?!<\/li>)[\s\S])*Old barn(?:(?!<\/li>)[\s\S])*<\/li>/)?.[0] ?? ''
assert(row && !row.includes('value="rotate"') && row.includes('value="revoke"'))

console.log(JSON.stringify({ oracle: 'api-key-form' }))
