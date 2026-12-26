import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { Auth, authCookieName, enableTwoFactor, generateTwoFactorSecret, generateTwoFactorToken } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { serverResponse } from '@stacksjs/router'
import { makeHash } from '@stacksjs/security'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { renderTemplate } from '@stacksjs/stx/render'
import { auditAllSecurityChains } from '../../app/Commands/SecurityVerifyChain'
import { eraseAccount, mentions, receiptDigest } from '../../app/Support/account-erasure/erase'
import { collectAccountExport, EXPORT_EXCLUDED_NAMESPACES } from '../../app/Support/account-export'
import { createContractorTicket, listContractorTickets } from '../../app/Support/fleet/contractor-tickets'
import { createFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { runWithIdempotency } from '../../app/Support/notifications/dispatcher'
import { registerHoldingWebhook } from '../../app/Support/integrations/webhooks'
import { recordHoldingAudit } from '../../app/Support/security/holding-audit'
import { ingestSecurityTriggers, setIncidentLegalHold } from '../../app/Support/security/incidents'
import { userFromNativeRequest } from '../../app/Support/session'
import { opsKvRows, opsKvSet } from '../../app/Support/sqlite-kv'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { grantFarmTeamAccess, listDelegatedGrantsForEmail } from '../../app/Support/team/access'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/**
 * Account deletion (GDPR Art. 17), end to end against a migrated database.
 *
 * Farmer A owns two holdings: one with nothing the law keeps, one with spray
 * and fertiliser records still inside their retention and a security incident
 * under legal hold. A also co-manages farmer B's holding through B's grant.
 * Farmer C has two-factor sign-in on and no holding.
 *
 * Proves: deletion is refused without same origin, the CSRF token, the
 * confirmation or the right password or code, and changes nothing then;
 * B's holding, its operational records and the grant B gave A are untouched;
 * the kept records stay, detached from A; everything else of A's goes; and
 * the receipt says what was kept and why.
 */
const origin = 'http://localhost'
const PASSWORD = 'not-a-production-password-1234'
const CSRF = 'fixture-double-submit-token'
const PASSWORD_HASH = await makeHash(PASSWORD)

interface Farmer { id: number, email: string, token: string }

async function farmer(tag: string): Promise<Farmer> {
  const email = `farmer-${tag}@example.test`
  const user = await db.insertInto('users').values({ name: `Farmer ${tag}`, email, password: PASSWORD_HASH, email_verified_at: '2026-01-01 00:00:00' }).returningAll().executeTakeFirst()
  assert(user?.id)
  const session = await Auth.loginUsingId(Number(user.id))
  assert(session)
  return { id: Number(user.id), email, token: String(session.token) }
}

async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await db.insertInto(table).values(values).returningAll().executeTakeFirst() as { id?: number } | undefined
  assert(row?.id, `${table} row created`)
  return Number(row.id)
}

const gateSignal = (zoneLabel: string) => ({ signals: [{ sensorName: 'Yard gate', kind: 'gate_contact' as const, zoneLabel, subject: 'human', confidence: 0.92 }] })

/** A holding with one of everything a farmer can have on it. */
async function holding(owner: number, tag: string) {
  const farm = await insert('farms', { user_id: owner, name: `Holding ${tag}`, slug: `holding-${tag}`, region: 'Bavaria', segment: 'arable' })
  const field = await insert('fields', { farm_id: farm, name: `Field ${tag}`, slug: `field-${tag}`, crop: 'wheat', hectares: 10, status: 'active' })
  const spareField = await insert('fields', { farm_id: farm, name: `Spare ${tag}`, slug: `spare-${tag}`, crop: 'grass', hectares: 5, status: 'active' })
  await insert('field_seasons', { farm_id: farm, field_id: field, year: 2026, crop: 'wheat', yield_t_ha: 7.5 })
  const drone = await insert('drones', { farm_id: farm, callsign: `D-${tag}`, model: 'Agras', payload: 'rgb' })
  const herd = await insert('herds', { farm_id: farm, field_id: field, name: `Herd ${tag}`, slug: `herd-${tag}`, species: 'sheep', head_count: 40 })
  const flown = await insert('missions', { farm_id: farm, field_id: field, drone_id: drone, purpose: 'targeted-weed-control', status: 'complete', flown_at: '2026-06-01 06:00:00', hectares_covered: 10 })
  await insert('missions', { farm_id: farm, field_id: spareField, purpose: 'field-mapping', status: 'scheduled' })
  const detection = await insert('detections', { farm_id: farm, mission_id: flown, field_id: field, kind: 'weed', label: 'Thistle', severity: 'high', status: 'open' })
  await insert('detection_photos', { farm_id: farm, detection_id: detection, sha256: 'a'.repeat(64), byte_length: 3, content_base64: 'AAAA' })
  await insert('flight_tracks', { farm_id: farm, mission_id: flown, started_at: '2026-06-01T06:00:00.000Z', duration_seconds: 10, points: '[[0,50,10,0,null,null],[10,50,10.001,0,null,null]]' })
  await insert('flight_frames', { farm_id: farm, mission_id: flown, sequence: 1, offset_seconds: 5, latitude: 50, longitude: 10, sha256: 'b'.repeat(64), byte_length: 3, content_base64: 'AAAA' })
  await insert('farm_aerials', { farm_id: farm, part: '10,50,10.1,50.1', outcome: 'picture', source: 'de-by', checked_at: '2026-06-01T06:00:00.000Z', sha256: 'c'.repeat(64), byte_length: 3, content_base64: 'AAAA' })
  await insert('herd_counts', { farm_id: farm, herd_id: herd, counted_at: '2026-06-01T06:00:00.000Z', head: 40, expected: 40, source: 'count' })
  await insert('herd_moves', { farm_id: farm, herd_id: herd, from_field_id: field, to_field_id: spareField, reason: 'rotation', status: 'planned' })
  await insert('farm_capabilities', { farm_id: farm, feature_slug: 'field-mapping', status: 'active' })
  await insert('authorized_presences', { farm_id: farm, label: 'Night shepherd', kind: 'staff_fob', identifier: `fob-${tag}` })
  await insert('perimeter_zones', { farm_id: farm, name: `Yard ${tag}` })
  await insert('security_permits', { farm_id: farm })
  await insert('security_sensors', { farm_id: farm, field_id: field, name: `Gate ${tag}`, kind: 'gate_contact' })
  // Written by the app's own chain writer, so the chain check can run after erasure.
  const incident = await ingestSecurityTriggers(farm, gateSignal(`Yard ${tag}`), new Date('2026-06-01T02:00:00Z'))
  assert(incident.ok, `incident on holding ${tag}`)
  const evidence = await insert('survey_evidence', { principal_id: owner, farm_id: farm, field_id: field, field_revision: 'r1', attempt_sha256: `a-${tag}`, source_sha256: 's', verifier_sha256: 'v', status: 'completed', verification_json: '{}' })
  await insert('survey_evidence_files', { evidence_id: evidence, relative_path: 'dataset/manifest.json', sha256: 'x', byte_length: 2, content_base64: 'e30=' })
  return { farm, field, spareField, drone, flown }
}

/** A confirmed application, the way confirmSpray and confirmNitrogen write one. */
async function application(farm: number, field: number, mission: number, operator: number, kind: 'spray' | 'nitrogen', appliedAt: string): Promise<number> {
  const farmName = String((await db.selectFrom('farms').select(['name']).where('id', '=', farm).executeTakeFirst())?.name)
  const map = await insert('treatment_maps', {
    mission_id: mission,
    field_id: field,
    product: kind === 'spray' ? 'Herbicide X' : 'KAS 27',
    format: 'isoxml',
    status: 'applied',
    notes: `Call ${farmName} before spraying`,
    approval_snapshot: JSON.stringify({ prescription: { farmId: farm, fieldId: field, farmName, productName: 'Herbicide X' }, revision: 'rev' }),
  })
  const lockout = kind === 'nitrogen' ? `N:${map}` : `lock-${map}`
  return insert('confirmed_applications', {
    lockout_id: lockout,
    farm_id: farm,
    field_id: field,
    treatment_map_id: map,
    applied_at: appliedAt,
    recorded_at: appliedAt,
    operator_id: operator,
    evidence: JSON.stringify({ entryId: lockout, mapId: map, revision: 'rev', operatorId: operator, appliedAt, operatorCertificateId: 'SKN-123' }),
  })
}

const a = await farmer('a')
const b = await farmer('b')
const c = await farmer('c')
const aClean = await holding(a.id, 'a1')
const aKept = await holding(a.id, 'a2')
const bHolding = await holding(b.id, 'b')

const keptSpray = await application(aKept.farm, aKept.field, aKept.flown, a.id, 'spray', '2026-06-01T08:00:00.000Z')
const expiredSpray = await application(aKept.farm, aKept.field, aKept.flown, a.id, 'spray', '2022-01-10T08:00:00.000Z')
const keptNitrogen = await application(aKept.farm, aKept.field, aKept.flown, a.id, 'nitrogen', '2020-03-01T08:00:00.000Z')
// A's kept holding: an incident under legal hold, with one more on each side
// of it in the holding's hash chain.
const held = await ingestSecurityTriggers(aKept.farm, gateSignal('Fuel bay'), new Date('2026-06-01T03:00:00Z'))
assert(held.ok)
const heldIncident = Number(held.incident.id)
assert((await setIncidentLegalHold([aKept.farm], heldIncident, true, 'POL-1', a.id)).ok, 'the incident is put under legal hold')
await db.updateTable('security_incidents').set({ field_id: aKept.field, retention_expires_at: '2027-06-30T00:00:00.000Z' }).where('id', '=', heldIncident).execute()
const later = await ingestSecurityTriggers(aKept.farm, gateSignal('Barn'), new Date('2026-06-01T04:00:00Z'))
assert(later.ok)
assert.equal((await auditAllSecurityChains()).brokenLinks, 0, 'every chain holds before erasure')
await application(bHolding.farm, bHolding.field, bHolding.flown, b.id, 'spray', '2026-06-01T08:00:00.000Z')
await insert('demo_requests', { name: 'Farmer a', email: a.email })
const bVisit = await insert('demo_requests', { name: 'Farmer b', email: b.email })

// The queue holds mail for A that never went out, and one for a person whose
// address only ends like A's.
const queued = (to: string) => JSON.stringify({ job: 'SendWelcomeEmail', payload: { to } })
await insert('jobs', { queue: 'emails', payload: queued(a.email.toUpperCase()), attempts: 0, available_at: 0 })
await insert('failed_jobs', { connection: 'database', queue: 'emails', payload: queued('someone@example.test'), exception: `Error: no route to <${a.email}>`, failed_at: '2026-06-01 00:00:00' })
const otherJob = await insert('jobs', { queue: 'emails', payload: queued(`anna.${a.email}`), attempts: 0, available_at: 0 })

// Operational records on every holding, through the modules that write them.
for (const [farm, owner] of [[aClean.farm, a.id], [aKept.farm, a.id], [bHolding.farm, b.id]] as const) {
  createFarmApiKey({ farmId: farm, userId: owner, label: 'Edge', scopes: ['fmis:read'], expiresInDays: 30 })
  assert(registerHoldingWebhook({ farmId: farm, label: 'Control room', url: 'https://hooks.example.com/farm', events: ['incident.created'] }).ok)
  recordHoldingAudit(farm, { actor: owner === a.id ? a.email : b.email, action: 'farm.profile_updated', target: `farm:${farm}`, outcome: 'allow' })
}
assert(grantFarmTeamAccess({ farmId: aClean.farm, email: 'helper@example.test', displayName: 'Helper', role: 'agronomist', invitedByUserId: a.id }).ok)
// B lets A co-manage B's holding. The grant ends with A's account, and the
// rest of B's records are untouched.
assert(grantFarmTeamAccess({ farmId: bHolding.farm, email: a.email, displayName: 'Farmer a', role: 'co_manager', invitedByUserId: b.id }).ok)
opsKvSet('holding_ai_act_ledger', String(aKept.farm), [{ id: 'ai-1', humanReviewer: a.email, status: 'approved' }], null)
// Idempotency receipts: one of A's own writes, one a device made for A's
// holding, and one of B's.
for (const [scope, owner] of [['herding-start:a', { userId: a.id }], ['security-trigger:a2', { farmId: aKept.farm }], ['herding-start:b', { userId: b.id }]] as const) {
  const replayed = await runWithIdempotency({ scope, owner, key: 'fixture-key', payload: {}, execute: async () => Response.json({ ok: true }) })
  assert.equal(replayed.status, 200, `receipt for ${scope}`)
}

// C turns two-factor sign-in on. The setup code's time step is then marked
// as an earlier one, as if C had set it up a minute ago, so the code for the
// current step is still unused.
const cSecret = generateTwoFactorSecret()
assert(await enableTwoFactor(c.id, cSecret, await generateTwoFactorToken(cSecret)), 'two-factor sign-in on for C')
await db.updateTable('users').set({ two_factor_last_used_step: 1 }).where('id', '=', c.id).execute()

// The access export covers what deletion covers: every row of A's holdings,
// their operational records, A's visit request and the access B gave A,
// with no credential in it.
noteCredentialCheck(String(a.token), Number(a.id))
const exported = await serverResponse(new Request(`${origin}/api/account/gdpr-export`, { headers: { Cookie: `${authCookieName()}=${a.token}` } }))
assert(exported instanceof Response)
assert.equal(exported.status, 200, `the export is served: ${exported.status}`)
const exportText = await exported.clone().text()
const archive = (await exported.json() as { categories: Record<string, any> }).categories
assert.deepEqual(archive.holdings.map((h: any) => h.holding.id), [aClean.farm, aKept.farm], 'both of A\'s holdings, and not B\'s')
const keptExport = archive.holdings[1]
for (const table of ['field_seasons', 'confirmed_applications', 'treatment_maps', 'security_incidents', 'farm_capabilities', 'survey_evidence', 'authorized_presences', 'herd_moves', 'detections', 'detection_photos', 'flight_tracks', 'farm_aerials', 'flight_frames', 'herd_counts']) {
  const rows = table === 'treatment_maps' || table === 'detections'
    ? (await db.selectFrom(table).select(['id']).where('field_id', 'in', [aKept.field, aKept.spareField]).execute()).length
    : (await db.selectFrom(table).select(['id']).where('farm_id', '=', aKept.farm).execute()).length
  assert(rows > 0, `the fixture has ${table} rows`)
  assert.equal(keptExport[table].length, rows, `every ${table} row is exported`)
}
assert.equal(keptExport.survey_evidence_files.length, 1, 'the survey files are listed')
assert(!('content_base64' in keptExport.survey_evidence_files[0]) && keptExport.survey_evidence_files[0].download.startsWith('/api/agriculture/survey-evidence/'), 'with where to download them, not their contents')
const cleanOps = archive.holdings[0].operational
for (const namespace of ['api_keys:farm', 'webhooks:subs', 'holding_audit_feed', 'team:grants'])
  assert(cleanOps[namespace]?.length, `the holding's ${namespace} records are exported`)
assert(keptExport.operational.holding_ai_act_ledger?.length, 'and the statutory ones')
assert(!Object.keys({ ...cleanOps, ...keptExport.operational }).some(ns => Object.hasOwn(EXPORT_EXCLUDED_NAMESPACES, ns)), 'no key material is exported')
assert(!/tokenHash|"secret"|password/i.test(exportText), 'no credential field is in the export')
assert.equal(archive.visitRequests.length, 1, 'A\'s visit request')
assert.deepEqual(archive.accessGrantedToYou.map((g: any) => g.farmId), [bHolding.farm], 'the access B gave A')

/** Every row of a holding, in every table deletion touches. */
async function snapshot(farmId: number): Promise<string> {
  const tables: Record<string, unknown[]> = {}
  tables.farms = await db.selectFrom('farms').selectAll().where('id', '=', farmId).execute()
  for (const table of ['fields', 'field_seasons', 'drones', 'herds', 'herd_counts', 'detection_photos', 'flight_tracks', 'farm_aerials', 'flight_frames', 'missions', 'herd_moves', 'farm_capabilities', 'authorized_presences', 'perimeter_zones', 'security_permits', 'security_sensors', 'security_incidents', 'survey_evidence', 'confirmed_applications'])
    tables[table] = await db.selectFrom(table).selectAll().where('farm_id', '=', farmId).orderBy('id').execute()
  const missions = (tables.missions as Array<{ id: number }>).map(m => m.id)
  tables.detections = missions.length ? await db.selectFrom('detections').selectAll().where('mission_id', 'in', missions).orderBy('id').execute() : []
  tables.treatment_maps = missions.length ? await db.selectFrom('treatment_maps').selectAll().where('mission_id', 'in', missions).orderBy('id').execute() : []
  return JSON.stringify(tables)
}

/** Every operational row that names a holding by id. */
function kvSnapshot(farmId: number, namespaces = ['api_keys:farm', 'webhooks:subs', 'holding_audit_feed', 'team:grants', 'holding_ai_act_ledger']): string {
  const rows: string[] = []
  for (const namespace of namespaces)
    rows.push(...opsKvRows(namespace).filter(row => row.key === String(farmId)).map(row => `${namespace}|${row.key}|${row.valueJson}`))
  return rows.join('\n')
}

async function userRow(id: number) {
  return await db.selectFrom('users').selectAll().where('id', '=', id).executeTakeFirst() as Record<string, unknown>
}

interface Post { farmer: Farmer, body: Record<string, unknown>, origin?: string | null, csrf?: string | null, html?: boolean }

// eslint-disable-next-line pickier/no-unused-vars
async function deleteRequest({ farmer: who, body, origin: from = origin, csrf = CSRF, html = false }: Post): Promise<Response> {
  const headers: Record<string, string> = {
    'Accept': html ? 'text/html' : 'application/json',
    'Content-Type': html ? 'application/x-www-form-urlencoded' : 'application/json',
    'Cookie': `${authCookieName()}=${who.token}${csrf ? `; X-CSRF-Token=${csrf}` : ''}`,
  }
  if (from) {
    headers.Origin = from
    headers['Sec-Fetch-Site'] = 'same-origin'
  }
  const payload = { ...body, ...(csrf ? { _token: csrf } : {}) }
  const response = await serverResponse(new Request(`${origin}/api/account/delete`, {
    method: 'POST',
    headers,
    body: html ? new URLSearchParams(Object.entries(payload).map(([k, v]) => [k, String(v)])).toString() : JSON.stringify(payload),
  }))
  assert(response instanceof Response)
  return response
}

async function render(page: string, url: string, cookies: Record<string, string>): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  scope.requestContext = { url: () => `${origin}${url}`, cookie: (name: string) => cookies[name] ?? null }
  scope.__stxServeContext = { locale: 'en' }
  return await renderTemplate(resolve(`resources/views/${page}.stx`), {
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
}

// The account page offers the deletion, says what the law keeps, and echoes
// the router's CSRF token into the form.
const page = await render('account', '/account', { [authCookieName()]: a.token, 'X-CSRF-Token': 'render-token' })
assert(page.includes('action="/api/account/delete"'), 'the account page has the delete form')
assert(page.includes('name="_token" value="render-token"'), 'the form carries the CSRF token the router minted')
const deleteForm = (html: string) => html.slice(html.indexOf('action="/api/account/delete"')).split('</form>')[0]!
assert(deleteForm(page).includes('name="password"') && !deleteForm(page).includes('name="code"'), 'without two-factor sign-in it asks for the password')
for (const kept of ['1 plant protection record', '1 fertiliser record', '1 security incident under legal hold'])
  assert(page.includes(kept), `the page says it keeps ${kept}`)
assert(!page.includes('gdpr-erasure'), 'the eligibility check button is gone')
const cPage = await render('account', '/account', { [authCookieName()]: c.token, 'X-CSRF-Token': 'render-token' })
assert(deleteForm(cPage).includes('name="code"') && !deleteForm(cPage).includes('name="password"'), 'with two-factor sign-in it asks for the code')

// Refusals change nothing.
const before = { a1: await snapshot(aClean.farm), a2: await snapshot(aKept.farm), b: await snapshot(bHolding.farm), kvA1: kvSnapshot(aClean.farm), kvA2: kvSnapshot(aKept.farm), kvB: kvSnapshot(bHolding.farm), userA: JSON.stringify(await userRow(a.id)) }
async function unchanged(why: string): Promise<void> {
  assert.equal(await snapshot(aClean.farm), before.a1, `${why}: A's first holding unchanged`)
  assert.equal(await snapshot(aKept.farm), before.a2, `${why}: A's second holding unchanged`)
  assert.equal(kvSnapshot(aClean.farm), before.kvA1, `${why}: A's operational records unchanged`)
  assert.equal(JSON.stringify(await userRow(a.id)), before.userA, `${why}: A's account unchanged`)
}
const refusals: Array<[string, Post, number]> = [
  ['another site', { farmer: a, body: { confirm: 'delete', password: PASSWORD }, origin: 'https://evil.example' }, 403],
  ['no CSRF token', { farmer: a, body: { confirm: 'delete', password: PASSWORD }, csrf: null }, 0],
  ['no confirmation', { farmer: a, body: { password: PASSWORD } }, 422],
  ['no password', { farmer: a, body: { confirm: 'delete' } }, 401],
  ['wrong password', { farmer: a, body: { confirm: 'delete', password: 'not-the-password-0000' } }, 401],
  ['a code for an account without two-factor sign-in', { farmer: a, body: { confirm: 'delete', code: '123456' } }, 401],
]
for (const [why, post, status] of refusals) {
  const response = await deleteRequest(post)
  if (status)
    assert.equal(response.status, status, `${why}: answered ${response.status}`)
  else
    assert(response.status >= 400, `${why}: refused, answered ${response.status}`)
  await unchanged(why)
}
const cBefore = JSON.stringify(await userRow(c.id))
const cPassword = await deleteRequest({ farmer: c, body: { confirm: 'delete', password: PASSWORD } })
assert.equal(cPassword.status, 401, 'two-factor account: the password alone is not enough')
const cWrongCode = await deleteRequest({ farmer: c, body: { confirm: 'delete', code: '000000' } })
assert.equal(cWrongCode.status, 401, 'two-factor account: a wrong code is refused')
assert.equal(JSON.stringify(await userRow(c.id)), cBefore, 'two-factor account: refused attempts change nothing')

// The operational step runs first, on its own connection. When the database
// step then fails, the account is left whole: its keys, grants and records
// are put back, and so is the grant B gave A.
const aIndexBefore = opsKvRows('team:email_index').find(row => row.key === a.email)?.valueJson
assert(aIndexBefore?.includes(String(bHolding.farm)), 'A\'s grant index names B\'s holding')
await db.unsafe(`CREATE TRIGGER refuse_farm_delete BEFORE DELETE ON farms BEGIN SELECT RAISE(ABORT, 'refused by fixture'); END`).execute()
const failed = await deleteRequest({ farmer: a, body: { confirm: 'delete', password: PASSWORD } })
await db.unsafe(`DROP TRIGGER refuse_farm_delete`).execute()
assert.equal(failed.status, 503, 'a failed database step is reported as a failure')
await unchanged('a failed database step')
assert.equal(kvSnapshot(aKept.farm), before.kvA2, 'a failed database step: the kept holding\'s operational records are back')
assert.equal(kvSnapshot(bHolding.farm), before.kvB, 'a failed database step: B\'s grant to A is back as it was')
assert.equal(opsKvRows('team:email_index').find(row => row.key === a.email)?.valueJson, aIndexBefore, 'and so is A\'s grant index')
assert(await userFromNativeRequest({ headers: new Headers({ cookie: `${authCookieName()}=${a.token}` }) }), 'A is still signed in')

// A deletes the account. The holding id in the body is ignored: deletion
// reaches only what A owns outright.
const deleted = await deleteRequest({ farmer: a, body: { confirm: 'delete', password: PASSWORD, farm_id: bHolding.farm } })
assert.equal(deleted.status, 200, `A's deletion went through: ${await deleted.clone().text()}`)
assert(deleted.headers.getSetCookie().some(cookie => cookie.startsWith(`${authCookieName()}=`)), 'the sign-in cookie is cleared')
const { data: receipt } = await deleted.json() as { data: Record<string, any> }

// Tenancy: B's holding and B's operational records are untouched, but for the
// grant B gave A, which ends with A's account.
const kvOtherThanGrants = ['api_keys:farm', 'webhooks:subs', 'holding_audit_feed', 'holding_ai_act_ledger']
assert.equal(await snapshot(bHolding.farm), before.b, 'B\'s holding is exactly as it was')
assert.equal(kvSnapshot(bHolding.farm, kvOtherThanGrants), before.kvB.split('\n').filter(line => !line.startsWith('team:grants|')).join('\n'), 'B\'s keys, webhooks and audit feed are exactly as they were')
const bGrantsBefore = JSON.parse(before.kvB.split('\n').find(line => line.startsWith('team:grants|'))!.split('|').slice(2).join('|')) as Array<Record<string, unknown>>
const bGrants = JSON.parse(opsKvRows('team:grants').find(row => row.key === String(bHolding.farm))!.valueJson) as Array<Record<string, unknown>>
assert.equal(bGrants.length, bGrantsBefore.length, 'B\'s team list keeps the grant, so B sees it ended')
const ended = bGrants.find(grant => grant.id === bGrantsBefore.find(g => g.email === a.email)!.id)!
assert.equal(ended.email, '[erased]', 'the ended grant no longer names A\'s address')
assert.equal(ended.displayName, '[erased]', 'or A\'s name')
assert(ended.revokedAt, 'and is revoked, so the address cannot pick it up again')
assert(!opsKvRows('team:grants').some(row => row.valueJson.includes(a.email)), 'no grant anywhere names A\'s address')
assert(!opsKvRows('team:email_index').some(row => row.key === a.email), 'A\'s grant index is gone')
assert.equal(receipt.erased.team_grants_ended, 1, 'the receipt counts the ended grant')
const receipts = await db.selectFrom('operation_receipts').select(['owner_user_id', 'owner_farm_id']).execute()
assert.deepEqual(receipts.map(r => [r.owner_user_id, r.owner_farm_id]), [[b.id, null]], 'A\'s receipts and its holding\'s go; B\'s stays')
assert.equal(receipt.erased.operation_receipts, 2, 'the receipt counts them')
assert((await userRow(b.id)).name === 'Farmer b', 'B\'s account is untouched')
assert(await userFromNativeRequest({ headers: new Headers({ cookie: `${authCookieName()}=${b.token}` }) }), 'B is still signed in')
assert(await db.selectFrom('demo_requests').selectAll().where('id', '=', bVisit).executeTakeFirst(), 'B\'s visit request stays')

for (const table of ['jobs', 'failed_jobs']) {
  const rows = await db.selectFrom(table).selectAll().execute() as { id: number, payload: string, exception?: string }[]
  assert(!rows.some(row => mentions(`${row.payload} ${row.exception ?? ''}`, a.email)), `no ${table} row names A`)
}
assert(await db.selectFrom('jobs').selectAll().where('id', '=', otherJob).executeTakeFirst(), 'mail to a longer address stays')

// A's account: anonymized, disabled, signed out everywhere, recorded in the ledger.
const aRow = await userRow(a.id)
assert.equal(aRow.name, '[erased]')
assert.notEqual(aRow.email, a.email)
assert(!String(aRow.email).includes('@'), 'the address is gone')
assert.equal(aRow.password, '[erased]')
assert(aRow.disabled_at, 'sign-in is disabled')
assert.equal(await userFromNativeRequest({ headers: new Headers({ cookie: `${authCookieName()}=${a.token}` }) }), null, 'A\'s session no longer signs anyone in')
assert.equal((await db.selectFrom('oauth_access_tokens').selectAll().where('user_id', '=', a.id).execute()).length, 0, 'A\'s tokens are gone')
const ledger = await db.selectFrom('gdpr_requests').selectAll().where('subject_id', '=', a.id).where('type', '=', 'erasure').execute()
assert.equal(ledger.length, 1, 'the erasure is recorded in the GDPR ledger')
assert.equal((await db.selectFrom('demo_requests').selectAll().where('email', '=', a.email).execute()).length, 0, 'A\'s visit requests are gone')

// The holding with nothing to keep is gone, every row of it.
const goneHolding = JSON.parse(await snapshot(aClean.farm)) as Record<string, unknown[]>
for (const [table, rows] of Object.entries(goneHolding))
  assert.equal(rows.length, 0, `A's first holding: ${table} is empty`)
assert.equal(kvSnapshot(aClean.farm), '', 'A\'s first holding: no key, webhook, audit entry or grant is left')
assert(!opsKvRows('team:email_index').some(row => row.valueJson.includes(String(aClean.farm)) && row.key === 'helper@example.test'), 'the helper\'s grant index no longer points at the holding')

// The holding with kept records is detached, and holds only what the law keeps.
const detached = await db.selectFrom('farms').selectAll().where('id', '=', aKept.farm).executeTakeFirst() as Record<string, unknown>
assert.equal(detached.user_id, null, 'the kept holding has no owner')
assert.equal(detached.name, '[erased]')
assert.equal(detached.region, null)
assert(detached.deleted_at, 'the kept holding is hidden')
const keptApps = (await db.selectFrom('confirmed_applications').select(['id']).where('farm_id', '=', aKept.farm).orderBy('id').execute()).map(r => Number(r.id))
assert.deepEqual(keptApps, [keptSpray, keptNitrogen].sort((x, y) => x - y), 'the spray and fertiliser records inside their retention stay; the expired one goes')
assert(!keptApps.includes(expiredSpray))
const incidents = await db.selectFrom('security_incidents').selectAll().where('farm_id', '=', aKept.farm).orderBy('id').execute() as Array<Record<string, unknown>>
assert.equal(incidents.length, 3, 'the incidents around the held one stay as links of its chain')
for (const row of incidents) {
  if (Number(row.id) === heldIncident) {
    assert.equal(row.purged_at, null, 'the incident under legal hold keeps its content')
    continue
  }
  assert(row.purged_at, 'the others are purged')
  assert.equal(row.fused_triggers, '[]', 'and keep none of their triggers')
  assert.equal(row.field_id, null, 'or the field they named')
  assert.deepEqual([row.zone_label, row.feedback_label, row.legal_hold_case_ref, row.legal_hold_by], ['', '', '', null], 'nor what the farmer typed')
  assert(!String(row.response_log).includes('user:'), 'nor which account acted')
}
assert.equal((await auditAllSecurityChains()).brokenLinks, 0, 'erasure leaves every hash chain intact')
const keptMaps = await db.selectFrom('treatment_maps').selectAll().where('field_id', '=', aKept.field).execute() as Array<Record<string, unknown>>
assert.equal(keptMaps.length, 2, 'the maps behind the two kept records stay')
for (const map of keptMaps) {
  const snapshot = JSON.parse(String(map.approval_snapshot))
  assert.equal(snapshot.prescription.farmName, '[erased]', 'a kept map no longer names the holding')
  assert.equal(snapshot.revision, 'rev', 'and keeps the revision the spray journal matches on')
  assert.equal(map.notes, null, 'and the farmer\'s notes are gone')
}
assert(!JSON.stringify(keptMaps).includes('Holding a2'), 'the holding\'s name appears nowhere in the kept maps')
const keptMission = await db.selectFrom('missions').selectAll().where('id', '=', aKept.flown).executeTakeFirst() as Record<string, unknown>
assert(keptMission, 'the flight behind the kept records stays')
assert.equal(keptMission.drone_id, null, 'its drone is gone and unlinked')
const fields = await db.selectFrom('fields').selectAll().where('farm_id', '=', aKept.farm).execute() as Array<Record<string, unknown>>
assert.deepEqual(fields.map(f => Number(f.id)), [aKept.field], 'only the field the kept records name stays')
assert(fields[0]!.deleted_at, 'and it is hidden')
for (const table of ['drones', 'herds', 'herd_counts', 'detection_photos', 'flight_tracks', 'farm_aerials', 'flight_frames', 'herd_moves', 'farm_capabilities', 'authorized_presences', 'perimeter_zones', 'security_permits', 'security_sensors', 'survey_evidence'])
  assert.equal((await db.selectFrom(table).selectAll().where('farm_id', '=', aKept.farm).execute()).length, 0, `the kept holding: ${table} is empty`)
const ai = opsKvRows('holding_ai_act_ledger').find(row => row.key === String(aKept.farm))
assert(ai, 'the automated-decision log of the kept holding is kept')
assert(!ai.valueJson.includes(a.email) && ai.valueJson.includes('[erased]'), 'and no longer carries A\'s address')
assert.equal(kvSnapshot(aKept.farm), `holding_ai_act_ledger|${aKept.farm}|${ai.valueJson}`, 'everything else operational on the kept holding is gone')

// The receipt says what was kept, why, and until when, and its digest holds.
assert.equal(receipt.regulation, 'GDPR Art. 17')
assert.equal(receipt.holdingsDeleted, 1)
assert.equal(receipt.holdingsDetached, 1)
assert.equal(receipt.accountAnonymized, true)
assert.equal(receipt.credentialsRevoked, true)
assert.deepEqual(receipt.kept, [
  { category: 'plant_protection_records', count: 1, retainUntil: '2029-12-31' },
  { category: 'fertiliser_records', count: 1, retainUntil: '2027-12-31' },
  { category: 'legal_hold_incidents', count: 1, retainUntil: '2027-06-30' },
])
assert.deepEqual(receipt.keptOperational, { holding_ai_act_ledger: 1 })
assert.equal(receipt.erased.farms, 1, 'the receipt counts the deleted holding')
assert.equal(receipt.erased.confirmed_applications, 1, 'and the expired spray record')
assert.equal(receipt.erased.security_incidents, 3, 'and the incidents without a hold: one deleted, two purged in the kept chain')
const { receiptSha256, ...body } = receipt
assert.equal(receiptSha256, receiptDigest(body as Parameters<typeof receiptDigest>[0]), 'the receipt digest matches its contents')

// A second attempt with the old session finds no one signed in.
const again = await deleteRequest({ farmer: a, body: { confirm: 'delete', password: PASSWORD } })
assert.equal(again.status, 401, 'the deleted account cannot act again')

// C deletes from the page, with the authenticator code, and lands on the receipt page.
const cDeleted = await deleteRequest({ farmer: c, body: { confirm: 'delete', code: await generateTwoFactorToken(cSecret) }, html: true })
assert.equal(cDeleted.status, 303, `C's deletion went through: ${cDeleted.status} ${cDeleted.headers.get('Location')}`)
const location = cDeleted.headers.get('Location') ?? ''
assert.match(location, /^\/account\/deleted\?ref=[0-9a-f]{16}$/, `C lands on the receipt page with nothing kept: ${location}`)
assert(cDeleted.headers.getSetCookie().some(cookie => cookie.startsWith(`${authCookieName()}=`)), 'C\'s sign-in cookie is cleared')
const cRow = await userRow(c.id)
assert.equal(cRow.name, '[erased]')
assert(!cRow.two_factor_secret, 'C\'s authenticator secret is gone')

// An address nobody confirmed may be somebody else's: access other farms gave it is neither shown nor ended with
// the account. A confirmed one takes its access along, and its tickets with it.
for (const [tag, confirmed] of [['unproven', false], ['proven', true]] as const) {
  const person = await farmer(tag)
  assert(grantFarmTeamAccess({ farmId: bHolding.farm, email: person.email, displayName: 'Seasonal help', role: 'contractor', invitedByUserId: b.id }).ok)
  const ticket = createContractorTicket({ farmId: bHolding.farm, contractorName: 'Seasonal help', contractorEmail: person.email, taskKind: 'harvesting', fieldName: 'North', plannedHectares: 4, rateEurPerHa: 40 })
  const subject = { id: person.id, name: `Farmer ${tag}`, email: person.email, emailVerified: confirmed }
  const exported = await collectAccountExport(subject)
  assert.equal((exported.accessGrantedToYou as unknown[]).length, confirmed ? 1 : 0, `${tag}: the export shows only access proven to be theirs`)
  await eraseAccount(subject)
  assert.equal(listDelegatedGrantsForEmail(person.email).length, confirmed ? 0 : 1, `${tag}: access given to the address`)
  assert.equal(listContractorTickets(bHolding.farm).find(({ ticketId }) => ticketId === ticket.ticketId)!.contractorEmail, confirmed ? null : person.email, `${tag}: who may report the ticket`)
}

const receiptPage = await render('account/deleted', `/account/deleted?ref=0123456789abcdef&plant_protection_records=1&plant_protection_records_until=2029-06-01&legal_hold_incidents=2`, {})
assert(receiptPage.includes('1 plant protection record'), 'the receipt page names the kept spray record')
assert(receiptPage.includes('2 security incidents under legal hold'), 'and the incidents under legal hold')
assert(receiptPage.includes('0123456789abcdef'), 'and the receipt reference')
const emptyReceipt = await render('account/deleted', '/account/deleted?ref=zz<script>', {})
assert(emptyReceipt.includes('{t:accountDeleted.nothingKept}') && !emptyReceipt.includes('<script>'), 'a malformed receipt shows nothing kept and no injected markup')

console.log(JSON.stringify({ oracle: 'account-erasure', refusals: refusals.length + 2, kept: receipt.kept.length }))
await log.flush()
