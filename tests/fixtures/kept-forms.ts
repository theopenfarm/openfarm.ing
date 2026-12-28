import assert from 'node:assert/strict'
import process from 'node:process'
import { authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { Window } from 'very-happy-dom'
import { translateTokens } from '../../app/Support/translations'
import { mountKeptForms } from '../../resources/functions/keep-form'
import { wallTimeToIso } from '../../app/Support/local-time'
import { listGdprBreaches, listGdprDsars } from '../../app/Support/security/gdpr-governance'
import type { PageLocale } from '../support/render-page'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const ORIGIN = 'http://localhost'
const PAGES = new Set(['login', 'register', 'dashboard', 'dashboard/fields', 'dashboard/sustainability', 'dashboard/fleet', 'dashboard/seasons', 'dashboard/security', 'dashboard/trees', 'dashboard/profile', 'farms/suggest', 'account'])

/** The site's own page for an address, in its language. */
async function pageAt(address: string, token: string | null): Promise<string> {
  const url = new URL(address, ORIGIN)
  const [, locale = 'en', page = ''] = /^\/(?:(de|nl)\/)?(.*)$/.exec(url.pathname)!
  assert(PAGES.has(page), `${address} is a page this test knows`)
  return translateTokens(await renderPage(page, { locale: locale as PageLocale, token, query: url.search.slice(1) }), locale as PageLocale)
}

/** Open a page, fill in and send one of its forms, and say where that left the visitor. */
async function fillIn(address: string, token: string | null, action: string, values: Record<string, string>, session = token) {
  const window = new Window({ url: `${ORIGIN}${address}` })
  window.document.documentElement!.innerHTML = await pageAt(address, token)
  const visited: string[] = []
  const scope = globalThis as unknown as Record<string, unknown>
  Object.assign(scope, {
    document: window.document,
    DOMParser: window.DOMParser,
    FormData: window.FormData,
    location: { href: `${ORIGIN}${address}`, assign: (to: string) => visited.push(to) },
  })
  scope.fetch = async (_: string, init: { body: Iterable<[string, string]> }) => {
    const answer = await submit(action, Object.fromEntries(init.body), { token: session ?? undefined, referer: address })
    if (answer.status !== 303)
      return answer
    const to = answer.headers.get('Location')!
    const signedIn = answer.headers.get('Set-Cookie')?.match(new RegExp(`${authCookieName()}=([^;]+)`))?.[1]
    return Object.defineProperty(new Response(await pageAt(to, signedIn ? decodeURIComponent(signedIn) : session)), 'url', { value: `${ORIGIN}${to}` })
  }

  const letGo = mountKeptForms()
  const form = Array.from(window.document.querySelectorAll('form')).find(candidate => candidate.getAttribute('action') === action) as any
  assert(form, `${address} has the form for ${action}`)
  const field = (name: string) => form.querySelector(`[name="${name}"]`)
  for (const [name, value] of Object.entries(values)) {
    assert(field(name), `${action} has a field ${name}`)
    field(name).value = value
  }
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  while (form.getAttribute('aria-busy') === 'true' && visited.length === 0)
    await Bun.sleep(5)
  letGo()
  const refusal = form.querySelector('[data-form-refusal]')
  return {
    visited: visited[0]?.replace(ORIGIN, '') ?? null,
    refusal: refusal.hidden ? null : refusal.textContent as string,
    typed: Object.fromEntries(Object.keys(values).map(name => [name, field(name).value as string])),
    invalid: Array.from(form.querySelectorAll('[aria-invalid="true"]')).map((element: any) => element.getAttribute('name')),
  }
}

const copy = (key: string, locale: PageLocale = 'en') => translateTokens(`{t:${key}}`, locale)

/** A refused form stays on the page, says why, and still holds every value. */
async function refused(address: string, token: string | null, action: string, values: Record<string, string>, reason: string, invalid: string[] = [], session = token) {
  assert.deepEqual(await fillIn(address, token, action, values, session), { visited: null, refusal: reason, typed: values, invalid }, `${action} from ${address}`)
}

const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }])
const newcomer = await visitor('newcomer@example.test')

// Sign-up and sign-in, in the visitor's language, with the fields to look at marked.
const account = { name: 'Rosa Klein', email: 'rosa@example.test', password: 'short' }
await refused('/register', null, '/api/auth/sign-up', account, copy('auth.weak'), ['password'])
await refused('/de/register', null, '/api/auth/sign-up', { ...account, email: 'rosa@example' }, copy('auth.invalid', 'de'), ['name', 'email'])
await refused('/login?next=%2Fdashboard%2Ffields', null, '/api/auth/sign-in', { email: 'owner@example.test', password: 'not-this-one' }, copy('auth.failed'), ['email', 'password'])

// The console's own forms.
await refused('/dashboard', newcomer.token, '/api/account/onboarding', { name: 'Hof Klein', region: 'Hesse', hectares: '-4', first_field_name: 'Lower meadow' }, copy('dashboard.noticeOnboarding'))
await refused('/dashboard/fields', owner.token, '/api/dashboard/fields', { name: 'North', crop: 'Rye', hectares: '-1', latitude: '48.6', longitude: '12.1' }, copy('fieldsConsole.errInvalid'))
await refused('/dashboard/fields', owner.token, '/api/dashboard/fields/import-geo', { name: 'North', crop: 'Rye', geometry: '{"type":"Polygon"' }, copy('fieldsConsole.geo.unreadable'))
await refused('/dashboard/sustainability', owner.token, '/api/agronomy/lots', { lot_code: ' ', crop: 'Rye', tonnes: '31.5' }, copy('sustainabilityConsole.errLot'))
await refused('/dashboard/fleet', owner.token, '/api/fleet/contractor-tickets', { contractor_name: 'MR Bayern Nord', planned_hectares: '-3' }, copy('fleetConsole.errTicket'))

await refused('/dashboard/seasons', owner.token, '/api/dashboard/seasons', { year: '2026', crop: 'Rye', yield_t_ha: '-3' }, copy('seasonsConsole.errInvalid'))
await refused('/de/dashboard/security', owner.token, '/api/security/lone-worker', { taskType: 'night_harvest', locationLabel: ' ' }, copy('dashboard.noticeSoloStart', 'de'))

const tree = { name: 'Old pear by the gate', variety: 'Conference', annual_price_eur: '2', harvest_months: 'Sep, Oct' }
await refused('/dashboard/trees', owner.token, '/api/dashboard/trees', tree, copy('treesConsole.errInvalid'))

// A farm's page and a suggested farm are long to fill in: one wrong line loses none of it.
await submit('/api/dashboard/profile/start', { farm_id: farm.id }, { token: owner.token })
await refused('/dashboard/profile', owner.token, '/api/dashboard/profile', { name: 'Hillside', tagline: 'Rye and hens', about: 'We grow rye.', founded_year: '3000' }, copy('farmEditor.errYear'))
await refused('/de/dashboard/profile', owner.token, '/api/dashboard/profile/posts', { kind: 'event', title: 'Open day', body: 'Come and see the hens.' }, copy('farmEditor.errPost', 'de'))
await refused('/farms/suggest', owner.token, '/api/farm-profiles/suggest', { name: 'Hof Nord', region: 'Bayern', town: 'Aying', source_url: 'https://list.example/nord', email: 'not an address', about: 'Sells eggs.' }, copy('farmSuggest.errContact'))

// A lot is refused for its own reason, not for "a valid lot code" whatever went wrong.
const lots = '/api/agronomy/lots'
await refused('/dashboard/sustainability', owner.token, lots, { lot_code: 'W-1', stage: 'buyer_delivery', tonnes: '4', buyer_ref: 'Mill' }, copy('sustainabilityConsole.lotRefused.harvest'))
assert.match(String((await fillIn('/dashboard/sustainability', owner.token, lots, { lot_code: 'W-1', field_id: String(farm.fields[0]), stage: 'harvest', tonnes: '10' })).visited), /ok=lot/, 'the crop is taken from the field')
await refused('/dashboard/sustainability', owner.token, lots, { lot_code: 'W-1', stage: 'buyer_delivery', tonnes: '11', buyer_ref: 'Mill' }, copy('sustainabilityConsole.lotRefused.mass'))
await refused('/dashboard/sustainability', owner.token, lots, { lot_code: 'W-1', stage: 'buyer_delivery', tonnes: '4', buyer_ref: '' }, copy('sustainabilityConsole.lotRefused.buyer'))

// The breach and data request forms make up nothing: every fact is asked for, and a refusal keeps it.
const breaches = '/api/security/gdpr/breaches'
const breachFacts = { title: 'Camera pictures sent to a neighbour', discovered_at_iso: '2026-06-01T08:30', estimated_affected_subjects: '3', data_encrypted_with_uncompromised_key: 'false', containment_actions: 'Asked them to delete the pictures.' }
await refused('/dashboard/security', owner.token, breaches, breachFacts, copy('securityConsole.errGdprBreach'))
assert.equal(listGdprBreaches(farm.id).length, 0)
const securityPage = await renderPage('dashboard/security', { token: owner.token, query: `farm=${farm.id}` })
for (const action of [breaches, '/api/security/gdpr/dsar']) {
  const form = securityPage.slice(securityPage.indexOf(`action="${action}"`)).split('</form>')[0]!
  assert.deepEqual([...form.matchAll(/type="hidden" name="(\w+)"/g)].map(match => match[1]), ['farm_id', 'operation'], `${action} hides no answers`)
}
const facts = new URLSearchParams({ ...breachFacts, farm_id: String(farm.id), operation: 'record', impacts: 'confidentiality' })
facts.append('affected_data_categories', 'aerial_or_cctv_imagery')
facts.append('affected_data_categories', 'contact_and_account')
const recorded = await serverResponse(new Request(`${ORIGIN}${breaches}`, {
  method: 'POST',
  headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${owner.token}` },
  body: facts,
}))
assert.match(String(recorded?.headers.get('Location')), /ok=gdpr_breach_recorded/)
const [breach] = listGdprBreaches(farm.id)
assert.deepEqual(breach?.affectedDataCategories, ['aerial_or_cctv_imagery', 'contact_and_account'])
assert.equal(breach.estimatedAffectedSubjects, 3)
assert.equal(breach.discoveredAt, wallTimeToIso('2026-06-01T08:30'), 'the time is read on the holding clock')
const asked = { subject_identifier: 'neighbour@example.test', received_at_iso: '2026-06-02T09:00', right_type: 'erasure_art17' }
await refused('/dashboard/security', owner.token, '/api/security/gdpr/dsar', { ...asked, identity_verified: '' }, copy('securityConsole.errGdprDsar'))
await submit('/api/security/gdpr/dsar', { ...asked, farm_id: farm.id, operation: 'record', identity_verified: 'false' }, { token: owner.token })
assert.equal(listGdprDsars(farm.id)[0]?.status, 'identity_pending', 'nobody is called verified unasked')
const registers = translateTokens(await renderPage('dashboard/security', { token: owner.token, query: `farm=${farm.id}` }), 'en')
assert(registers.includes('Overdue since') && registers.includes('Waiting for proof of identity') && registers.includes('Delete their data'))
assert(!/erasure_art17 ·|>\s*identity_pending|high_risk_notify/.test(registers), 'no raw codes')

// A session that ended meanwhile, or no answer at all, is said too, and nothing typed is lost.
await refused('/dashboard/fields', owner.token, '/api/dashboard/fields', { name: 'North', crop: 'Rye', hectares: '4' }, copy('forms.signedOut'), [], 'ended')
await refused('/dashboard/sustainability', owner.token, '/api/agronomy/lots', { lot_code: 'LOT-2026-WW-01', crop: 'Rye' }, copy('forms.signedOut'), [], 'ended')
assert.equal((await db.selectFrom('fields').select(['id']).where('farm_id', '=', farm.id).execute()).length, 1, 'no refused field was saved')

// A form that goes through takes the visitor on, and sign-in to the page it was asked for.
const saved = await fillIn('/dashboard/fields', owner.token, '/api/dashboard/fields', { name: 'North', crop: 'Rye', hectares: '4' })
assert.equal(saved.visited, `/dashboard/fields?farm=${farm.id}&ok=field_created`)
const joined = await fillIn('/register', null, '/api/auth/sign-up', { ...account, password: 'long-enough-for-this-1234' })
assert.equal(joined.visited, '/login?ok=check_email', 'a finished sign-up is not mistaken for an ended session')

// Every page that asks a visitor to sign in brings them back to it, without its one-time notices.
const signInLink = async (page: string, query: string) => translateTokens(await renderPage(page, { query }), 'en').match(/href="(\/login[^"]*)" class="(?:btn|inline-flex mt-4)/)?.[1]?.replaceAll('&amp;', '&')
assert.equal(await signInLink('dashboard/flights', 'farm=3&ok=scheduled'), '/login?next=%2Fdashboard%2Fflights%3Ffarm%3D3')
assert.equal(await signInLink('dashboard/planning', 'farm=3'), '/login?next=%2Fdashboard%2Fplanning%3Ffarm%3D3')
assert.equal(await signInLink('dashboard/surveys', ''), '/login?next=%2Fdashboard%2Fsurveys')
assert.equal(await signInLink('account', ''), '/login?next=%2Faccount')
assert.equal(await signInLink('dashboard', ''), '/login')

// A wrong password keeps the page asked for; another site's address is never carried.
const signIn = async (next: string, password: string) => (await submit('/api/auth/sign-in', { email: 'rosa@example.test', password, next }, { referer: '/de/login' })).headers.get('Location')
assert.equal(await signIn('/dashboard/flights?farm=3', 'wrong'), '/de/login?e=failed&next=%2Fdashboard%2Fflights%3Ffarm%3D3')
assert.equal(await signIn('/dashboard/flights?farm=3', 'long-enough-for-this-1234'), '/de/dashboard/flights?farm=3')
for (const elsewhere of ['//evil.example', 'https://evil.example/', '/\\evil.example', '/de//evil.example', '/api/account/delete']) {
  assert.equal(await signIn(elsewhere, 'wrong'), '/de/login?e=failed', elsewhere)
  assert.equal(await signIn(elsewhere, 'long-enough-for-this-1234'), '/de/dashboard', elsewhere)
}
const social = await renderPage('login', { query: 'next=%2Fdashboard%2Fflights' })
assert(social.includes('/api/auth/google/redirect?next=%2Fdashboard%2Fflights'))
const unanswered = await serverResponse(new Request(`${ORIGIN}/api/auth/google/redirect?next=%2F%2Fevil.example`))
assert(!String(unanswered?.headers.get('Set-Cookie')).includes('evil'))

console.log(JSON.stringify({ oracle: 'kept-forms' }))
