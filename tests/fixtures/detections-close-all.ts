import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { countText, fillPlaceholders, translationsFor } from '../../app/Support/translations'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const OPEN = 460
const owner = await visitor('owner@example.test')
const neighbour = await visitor('neighbour@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }])
const second = await holding(owner, 'Riverside', [{ name: 'Low Meadow', hectares: 4 }])
const theirs = await holding(neighbour, 'Next Door', [{ name: 'Long Acre', hectares: 9 }])

async function flight(place: { id: number, fields: number[] }): Promise<number> {
  const row = await db.insertInto('missions').values({ farm_id: place.id, field_id: place.fields[0], purpose: 'targeted-weed-control', status: 'complete', flown_at: '2026-06-01T06:00:00.000Z' } as any).returning(['id']).executeTakeFirst()
  return Number(row!.id)
}
async function find(place: { id: number, fields: number[] }, mission: number, count: number, status = 'open') {
  for (let i = 0; i < count; i++)
    await db.insertInto('detections').values({ mission_id: mission, field_id: place.fields[0], farm_id: place.id, kind: 'weed', label: `Thistle ${i}`, severity: 'low', status } as any).execute()
}
const mission = await flight(farm)
// The neighbour's and the second holding's rows sit between this holding's own.
await find(farm, mission, 200)
await find(theirs, await flight(theirs), 3)
await find(second, await flight(second), 2)
await find(farm, mission, OPEN - 200)
await find(farm, mission, 4, 'dismissed')

const statuses = async (id: number) => {
  const rows = await db.selectFrom('detections').select(['status']).where('farm_id', '=', id).execute() as { status: string }[]
  return Object.fromEntries(['open', 'treated', 'dismissed'].map(status => [status, rows.filter(row => row.status === status).length]))
}

// The dialog names every open detection, not the hundred on the page.
const page = await renderPage('dashboard/detections', { token: owner.token, query: `farm=${farm.id}` })
const form = page.match(/<form[^>]*action="\/api\/dashboard\/detections\/bulk"[\s\S]*?<\/form>/)?.[0] ?? ''
const copy = translationsFor('en').detections
assert(form.includes(countText(OPEN, copy.confirmAllTreatedOne, copy.confirmAllTreatedOther)), `the dialog says ${OPEN}`)
assert.notEqual(fillPlaceholders(copy.confirmAllTreatedOther, { count: OPEN }), copy.confirmAllTreatedOther)
const hidden = (name: string) => form.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? ''
const fields = { farm_id: hidden('farm_id'), all_open_through: hidden('all_open_through'), intent: hidden('intent') || 'treated' }
assert.equal(fields.farm_id, String(farm.id))

// A flight lands while the dialog is open. Nobody has seen that find.
await find(farm, mission, 1)

// Somebody else's holding, a missing holding and a reopening are refused, and change nothing.
const before = await statuses(farm.id)
assert.equal((await submit('/api/dashboard/detections/bulk', { ...fields, farm_id: String(theirs.id) }, { token: owner.token, json: true })).status, 403)
for (const refused of [
  { all_open_through: fields.all_open_through, intent: 'treated' },
  { ...fields, all_open_through: '-1' },
  { ...fields, list: 'severity=worst' },
  { ...fields, list: 'field=north' },
  { ...fields, intent: 'open' },
  { ...fields, intent: 'confirm' },
])
  assert.equal((await submit('/api/dashboard/detections/bulk', refused, { token: owner.token, json: true })).status, 422)
assert.deepEqual(await statuses(farm.id), before)
assert.deepEqual(await statuses(theirs.id), { open: 3, treated: 0, dismissed: 0 })

const closed = await submit('/api/dashboard/detections/bulk', fields, { token: owner.token })
assert.equal(closed.status, 303)
assert.match(String(closed.headers.get('location')), new RegExp(`ok=treated&updated=${OPEN}&skipped=0`))
assert.deepEqual(await statuses(farm.id), { open: 1, treated: OPEN, dismissed: 4 }, 'all of them, and only what was shown')
assert.deepEqual(await statuses(second.id), { open: 2, treated: 0, dismissed: 0 }, 'the other holding of the same farmer is untouched')
assert.deepEqual(await statuses(theirs.id), { open: 3, treated: 0, dismissed: 0 })

// Someone let onto one field closes what is on that field, and nothing else on the holding.
const helper = await visitor('helper@example.test')
const shared = await holding(owner, 'Two Fields', [{ name: 'Granted', hectares: 5 }, { name: 'Kept back', hectares: 6 }])
await find(shared, await flight(shared), 3)
const other = { id: shared.id, fields: [shared.fields[1]!] }
await find(other, await flight(other), 2)
assert(grantFarmTeamAccess({ farmId: shared.id, email: 'helper@example.test', displayName: 'Helper', role: 'agronomist', fieldIds: [shared.fields[0]!], invitedByUserId: owner.id }).ok)
const own = await submit('/api/dashboard/detections/bulk', { farm_id: String(shared.id), all_open_through: '999999', intent: 'treated' }, { token: helper.token, json: true })
assert.equal(own.status, 200)
assert.equal((await own.json()).updated, 3)
const left = await db.selectFrom('detections').select(['field_id']).where('farm_id', '=', shared.id).where('status', '=', 'open').execute()
assert.deepEqual(left.map(row => Number(row.field_id)), [shared.fields[1], shared.fields[1]], 'the field outside the grant keeps its findings')

console.log(JSON.stringify({ oracle: 'detections-close-all' }))
