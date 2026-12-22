import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { renderTemplate } from '@stacksjs/stx/render'
import en from '../../resources/translations/en.json'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/**
 * The two links a farmer hands to people without an account: the
 * first-responder pass and the fawn rescue link. Each shows only what the
 * farmer recorded, opens at its own page, and stops opening once ended.
 */
const origin = 'http://localhost'
const user = await db.insertInto('users').values({ name: 'Link farmer', email: 'link-farmer@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const cookie = `${authCookieName()}=${session.token}`

/** A capability page as a visitor without an account gets it, in English. */
async function renderPage(view: string, token: string): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  scope.requestContext = { url: () => `${origin}/${view}/${token}`, cookie: () => null }
  scope.__stxServeContext = { locale: 'en' }
  const html = await renderTemplate(resolve(`resources/views/${view}/[token].stx`), {
    context: { params: { token } },
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
  return html.replace(/\{t!?:([a-z][\w.-]*)\}/gi, (marker, key: string) => {
    let node: unknown = en
    for (const part of key.split('.'))
      node = (node as Record<string, unknown> | undefined)?.[part]
    return typeof node === 'string' ? node : marker
  })
}

async function call(method: 'GET' | 'POST', path: string, body?: Record<string, string>, as: 'form' | 'json' = 'json', signedIn = true): Promise<Response> {
  const headers = new Headers({ 'Accept': as === 'json' ? 'application/json' : 'text/html', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin' })
  if (signedIn)
    headers.set('Cookie', cookie)
  if (body)
    headers.set('Content-Type', as === 'json' ? 'application/json' : 'application/x-www-form-urlencoded')
  const response = await serverResponse(new Request(`${origin}${path}`, {
    method,
    headers,
    body: body ? (as === 'json' ? JSON.stringify(body) : new URLSearchParams(body).toString()) : undefined,
  }))
  assert(response instanceof Response)
  return response
}

const onboarded = await call('POST', '/api/account/onboarding', { name: 'Hillside', region: 'Bavaria', segment: 'arable', hectares: '42', first_field_name: 'Meadow', first_field_hectares: '6.5', first_field_crop: 'Grass' })
assert.equal(onboarded.status, 201)
const farm = await db.selectFrom('farms').select(['id']).where('user_id', '=', Number(user.id)).executeTakeFirst()
const field = await db.selectFrom('fields').select(['id']).where('farm_id', '=', Number(farm?.id)).executeTakeFirst()
assert(farm?.id && field?.id)
const farmId = String(farm.id)

// 1. A pass with no gate position is refused: there is no example to fall back on.
const noGate = await call('POST', '/api/security/emergency-pass', { farm_id: farmId, responder_kind: 'fire_brigade', gate_label: 'North gate' }, 'form')
assert.equal(noGate.status, 303)
assert.match(noGate.headers.get('location') ?? '', /e=emergency_pass/, 'a pass without a gate position is refused')

const noNumber = await call('POST', '/api/security/emergency-pass', { farm_id: farmId, responder_kind: 'fire_brigade', gate_label: 'North gate', gate_lat: '52.1234', gate_lon: '5.4321', contact_phone: 'ask at the farm' }, 'form')
assert.match(noNumber.headers.get('location') ?? '', /e=emergency_pass/, 'a contact number nobody can dial is refused, not dropped')

// 2. A pass with a gate opens at its own page and shows only what was entered.
const issued = await call('POST', '/api/security/emergency-pass', { farm_id: farmId, responder_kind: 'fire_brigade', gate_label: 'North gate', gate_lat: '52,1234', gate_lon: '5.4321', contact_name: 'Ana Klein', contact_phone: '+49 (0) 171 234-5678', water_source_note: 'Pond behind the cow shed', valid_hours: '4' }, 'form')
assert.equal(issued.status, 303)
const passToken = (issued.headers.get('location') ?? '').match(/\/emergency\/([^/?#]+)$/)?.[1]
assert(passToken, `the farmer lands on the pass page: ${issued.headers.get('location')}`)
const shown = await call('GET', `/api/security/emergency-pass/${passToken}`, undefined, 'json', false)
assert.equal(shown.status, 200)
const pass = (await shown.json() as { data: Record<string, unknown> }).data
assert.equal(pass.gateLabel, 'North gate')
assert.equal(pass.gateLat, 52.1234, 'a decimal comma is read as a decimal point')
assert.equal(pass.waterSourceNote, 'Pond behind the cow shed')
assert.equal(pass.chemicalHazardNote, null, 'an empty note is not recorded, never an example')
assert.equal(shown.headers.get('referrer-policy'), 'no-referrer')

const pageHtml = await renderPage('emergency', passToken)
assert(pageHtml.includes('North gate') && pageHtml.includes('Pond behind the cow shed'), 'the page shows the gate and the note entered')
assert(pageHtml.includes('Not recorded by the farm.'), 'an empty note reads as not recorded')
assert(pageHtml.includes('Ana Klein') && pageHtml.includes('href="tel:+491712345678"'), 'the contact can be called from the page')
assert(!/\{t!?:/.test(pageHtml), 'every marker on the pass page has English copy')
const passId = passToken.split('.')[1]!
const ended = await call('POST', `/api/security/emergency-pass/${passId}/revoke`, { farm_id: farmId }, 'form')
assert.match(ended.headers.get('location') ?? '', /ok=emergency_pass_revoked/)
assert.equal((await call('GET', `/api/security/emergency-pass/${passToken}`, undefined, 'json', false)).status, 403, 'an ended pass no longer opens')
const endedPage = await renderPage('emergency', passToken)
assert(endedPage.includes('This pass has expired or the farm ended it.'), 'the page says the pass has ended')
assert(!endedPage.includes('tel:') && !endedPage.includes('Ana Klein'), 'and the contact is gone with it')

// 3. A field with no recent wildlife find has nothing to share.
const nothing = await call('POST', '/api/wildlife/rescue-links', { farm_id: farmId, field_id: String(field.id) }, 'form')
assert.match(nothing.headers.get('location') ?? '', /e=rescue_nofinds/, 'no finds, no rescue link')

// 4. The field's own recent find is shared, rescued once, and the link can be ended.
const search = await db.insertInto('missions').values({ farm_id: farm.id, field_id: field.id, purpose: 'wildlife-rescue', status: 'complete', flown_at: new Date().toISOString().replace('T', ' ').slice(0, 19), hectares_covered: 4 }).returningAll().executeTakeFirst()
assert(search?.id)
await db.insertInto('detections').values({ farm_id: farm.id, mission_id: search.id, field_id: field.id, kind: 'wildlife', label: 'Fawn by the hedge', confidence: 0.91, severity: 'high', x: 0.4, y: 0.6, latitude: 52.1301, longitude: 5.4402, status: 'open' } as any).execute()
const shared = await call('POST', '/api/wildlife/rescue-links', { farm_id: farmId, field_id: String(field.id) }, 'form')
const rescueToken = (shared.headers.get('location') ?? '').match(/\/rescue\/([^/?#]+)$/)?.[1]
assert(rescueToken, `the farmer lands on the rescue page: ${shared.headers.get('location')}`)
const rescueHtml = await renderPage('rescue', rescueToken)
assert(rescueHtml.includes('52.13010, 5.44020'), 'the rescue page shows the find\'s position')
assert(rescueHtml.includes('Fawn by the hedge'), 'the rescue page names the find')
assert(!/\{t!?:/.test(rescueHtml), 'every marker on the rescue page has English copy')
const rescue = await call('GET', `/api/wildlife/rescue/${rescueToken}`, undefined, 'json', false)
assert.equal(rescue.status, 200)
const pins = (await rescue.json() as { data: { pins: Array<{ id: string, lat: number, lon: number }> } }).data.pins
assert.equal(pins.length, 1)
assert.deepEqual([pins[0]!.lat, pins[0]!.lon], [52.1301, 5.4402], 'the pin is the find, at its own position')

assert.equal((await call('POST', `/api/wildlife/rescue/${rescueToken}/confirm`, { pin_id: pins[0]!.id, volunteer: 'Jan' }, 'json', false)).status, 200)
assert.equal((await call('POST', `/api/wildlife/rescue/${rescueToken}/confirm`, { pin_id: pins[0]!.id, volunteer: 'Piet' }, 'json', false)).status, 409, 'the first rescue mark stands')

const sessionId = rescueToken.split('.')[1]!
const endedLink = await call('POST', `/api/wildlife/rescue-links/${sessionId}/revoke`, { farm_id: farmId }, 'form')
assert.match(endedLink.headers.get('location') ?? '', /ok=rescue_revoked/)
assert.equal((await call('GET', `/api/wildlife/rescue/${rescueToken}`, undefined, 'json', false)).status, 403, 'an ended rescue link no longer opens')

console.log(JSON.stringify({ oracle: 'capability-links' }))
