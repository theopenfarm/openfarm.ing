import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { checkFieldEntryClearance, listFieldSprayLockouts, PHI_REI_LOCKOUTS_NS } from '../../app/Support/agronomy/phi-rei-lockout'
import { checkVeterinaryDispatchClearance, listVeterinaryTreatments } from '../../app/Support/herding/veterinary-withdrawal'
import { isoToWallMinute } from '../../app/Support/local-time'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { opsKvGet } from '../../app/Support/sqlite-kv'
import { listTeamGrants } from '../../app/Support/team/access'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage, visibleText } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const neighbour = await visitor('neighbour@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12 }, { name: 'Low Meadow', hectares: 7 }])
const other = await holding(neighbour, 'Next door', [{ name: 'Yard', hectares: 3 }])
const [field, second] = farm.fields as [number, number]
await db.insertInto('herds').values({ farm_id: farm.id, name: 'Cows', slug: 'cows', species: 'cattle', head_count: 20 } as any).execute()
const herdId = Number((await db.selectFrom('herds').select(['id']).executeTakeFirst())!.id)

const answer = async (path: string, values: Record<string, string | number>, who = owner, at = farm) =>
  new URL(String((await submit(path, { farm_id: at.id, ...values }, { token: who.token })).headers.get('location')), 'http://localhost').searchParams.toString().replace(`farm=${at.id}&`, '')
const page = async (name: string) => visibleText(await renderPage(name, { token: owner.token, query: `farm=${farm.id}` }))
const DAY = 86_400_000

// A spray two days ago counts from then, not from when it was typed in.
const sprayed = isoToWallMinute(new Date(Date.now() - 2 * DAY).toISOString())
const spray = { field_id: field, product_name: 'Fungicide', rei_hours: 24, grazing_ban_days: 3, phi_days: 21 }
assert.equal(await answer('/api/agronomy/phi-rei', { ...spray, sprayed_at: sprayed }), 'ok=lockout_recorded')
const [lock] = listFieldSprayLockouts(farm.id)
assert(lock && isoToWallMinute(lock.sprayedAt) === sprayed && lock.fieldName === 'Top Ten')
assert(checkFieldEntryClearance(farm.id, field, 'human_scout').cleared && !checkFieldEntryClearance(farm.id, field, 'harvest').cleared)
// The page gives the ends still to come, and leaves out a lockout that is over.
assert.equal(await answer('/api/agronomy/phi-rei', { ...spray, product_name: 'Long gone', phi_days: 1, grazing_ban_days: 1, sprayed_at: sprayed }), 'ok=lockout_recorded')
let shown = await page('dashboard/sustainability')
assert(shown.includes('Fungicide') && shown.includes('Harvest from') && shown.includes('Grazing from') && !shown.includes('Entry from'))
const [running, notInJournal] = shown.split('not in the spray journal yet')
assert(notInJournal && !running!.includes('Long gone') && notInJournal.includes('Long gone') && notInJournal.includes('Fungicide'), 'both sprays still need their details')
// The details of a spray without a map go into the journal from the same page, once.
const gone = listFieldSprayLockouts(farm.id, field).find(entry => entry.productName === 'Long gone')!
const details = { lockout_id: gone.id, crop: 'Barley', eppo_code: 'horvw', treated_hectares: '1', rate: '0.8', rate_unit: 'l_ha', bvl_registration_no: '008412-00', bee_class: 'B4', operator_name: 'Ada Feld', operator_certificate_id: 'SKN-1', iacs_parcel: 'DEBYLI0123456789', growth_stage_bbch: '', wind_speed_ms: '', delta_t_c: '', waterway_buffer_m: '' }
assert.equal(await answer('/api/compliance/spray-journal', { ...details, eppo_code: 'x' }), 'e=spray_record')
assert.equal(await answer('/api/compliance/spray-journal', details, neighbour, other), 'e=spray_record')
assert.equal(await answer('/api/compliance/spray-journal', details), 'ok=spray_recorded')
assert.equal(await answer('/api/compliance/spray-journal', details), 'e=spray_record')
shown = await page('dashboard/sustainability')
assert(!shown.includes('Long gone'))
const refusedSprays: Record<string, string | number>[] = [{ phi_days: 2100 }, { rei_hours: 721 }, { sprayed_at: isoToWallMinute(new Date(Date.now() + DAY).toISOString()) }]
for (const bad of refusedSprays)
  assert.equal(await answer('/api/agronomy/phi-rei', { ...spray, ...bad }), 'e=lockout', JSON.stringify(bad))

// Voided with a reason, by the holding only, once; it no longer locks and stays on record.
const voidLock = `/api/agronomy/phi-rei/${lock.id}/void`
assert.equal(await answer(voidLock, {}), 'e=lockout_void')
assert.equal(await answer(voidLock, { reason: 'x' }, neighbour, other), 'e=lockout_void')
// Only the citation matters here, so the map it belongs to is left out.
const journal = new Database(privateDatabase, { readwrite: true })
journal.run('INSERT INTO confirmed_applications(lockout_id, farm_id, field_id, treatment_map_id, applied_at, recorded_at, operator_id, evidence) VALUES (?, ?, ?, 1, ?, ?, ?, \'{}\')', [lock.id, farm.id, field, lock.sprayedAt, lock.sprayedAt, owner.id])
journal.close()
assert.equal(await answer(voidLock, { reason: 'Wrong field' }), 'e=lockout_void', 'the spray journal cites it')
assert.equal(listFieldSprayLockouts(farm.id, field).length, 2)
await db.deleteFrom('confirmed_applications').where('lockout_id', '=', lock.id).execute()
assert.equal(await answer(voidLock, { reason: 'Wrong field' }), 'ok=lockout_voided')
assert.equal(await answer(voidLock, { reason: 'Again' }), 'e=lockout_void')
assert(checkFieldEntryClearance(farm.id, field, 'harvest').cleared)
assert(!listFieldSprayLockouts(farm.id).some(entry => entry.id === lock.id))
const kept = opsKvGet<{ id: string, voidReason?: string, voidedBy?: string }[]>(PHI_REI_LOCKOUTS_NS, `${farm.id}:${field}`)!.find(entry => entry.id === lock.id)!
assert.deepEqual([kept.voidReason, kept.voidedBy], ['Wrong field', owner.email])

// A vet treatment from the herding page holds milk and meat until its periods end, or until it is voided.
const treatment = { herd_id: herdId, product_name: 'PenStrep', active_substance: 'Penicillin', is_antibiotic: 'true', treated_head_count: 3, treatment_days: 3, milk_withdrawal_days: 5, meat_withdrawal_days: 28, administered_at: sprayed }
const refusedTreatments: Record<string, string | number>[] = [{ milk_withdrawal_days: '' }, { treated_head_count: 21 }, { meat_withdrawal_days: 401 }]
for (const bad of refusedTreatments)
  assert.equal(await answer('/api/herding/veterinary', { ...treatment, ...bad }), 'e=treatment', JSON.stringify(bad))
assert.equal(await answer('/api/herding/veterinary', treatment), 'ok=treatment_recorded')
const [course] = listVeterinaryTreatments(farm.id)
assert(course && course.herdName === 'Cows' && course.isAntibiotic && isoToWallMinute(course.administeredAt) === sprayed)
assert(!checkVeterinaryDispatchClearance(farm.id, herdId, 'milk_delivery').cleared)
shown = await page('dashboard/herding')
assert(shown.includes('PenStrep') && shown.includes('Milk from') && shown.includes('Meat from'))
assert.equal(await answer(`/api/herding/veterinary/${course.id}/void`, { reason: 'Entered twice' }), 'ok=treatment_voided')
assert(checkVeterinaryDispatchClearance(farm.id, herdId, 'milk_delivery').cleared)
assert(!(await page('dashboard/herding')).includes('PenStrep'))

// Ticked fields limit a grant to them; none ticked covers the holding.
noteCredentialCheck(owner.token, owner.id)
async function invite(email: string, fields: number[]) {
  const body = new URLSearchParams({ farm_id: String(farm.id), email, display_name: email, role: 'agronomist', valid_days: '14' })
  for (const id of fields)
    body.append('field_ids', String(id))
  const response = await serverResponse(new Request('http://localhost/api/team/grants', { method: 'POST', headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': 'http://localhost', 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${owner.token}` }, body }))
  assert.match(String(response!.headers.get('location')), /ok=invited/)
  return listTeamGrants(farm.id).find(grant => grant.email === email)!.fieldIds
}
assert.deepEqual(await invite('one@example.test', [second]), [second])
assert.deepEqual(await invite('both@example.test', [field, second]), [field, second])
assert.equal(await invite('all@example.test', []), null)
const team = await page('dashboard/team')
assert(team.includes('Top Ten, Low Meadow') && team.includes('{t:teamConsole.wholeHolding}'))

console.log(JSON.stringify({ oracle: 'waiting-period-forms' }))
