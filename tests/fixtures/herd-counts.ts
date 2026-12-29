import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { CaptureEmailDriver, mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { herdCountHistory } from '../../app/Support/herding/herd-counts'
import { waitingDeliveries } from '../../app/Support/notifications/outbox'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const helper = await visitor('helper@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12 }])
assert(grantFarmTeamAccess({ farmId: farm.id, email: helper.email, displayName: 'Helper', role: 'co_manager', invitedByUserId: owner.id }).ok)

const herdOf = async (id: number) => {
  const row = await db.selectFrom('herds').select(['head_count', 'expected_head', 'name']).where('id', '=', id).executeTakeFirst()
  return { head: Number(row?.head_count), expected: Number(row?.expected_head), name: String(row?.name) }
}
const missingMails = () => CaptureEmailDriver.all().filter(message => String(message.subject).startsWith('Animals missing'))
const countAs = async (token: string, id: number, values: Record<string, string | number>) => {
  const answer = await submit(`/api/dashboard/herds/${id}/count`, { farm_id: farm.id, ...values }, { token, json: true })
  // The route queues the alert before returning. Cold template rendering can
  // take longer than a fixed delay. Wait for delivery, including any duplicate.
  const pending = () => waitingDeliveries(farm.id).some(item => item.event === 'herd.animals_missing' && item.channel === 'email')
  for (let i = 0; i < 200 && pending(); i++)
    await Bun.sleep(25)
  assert(!pending(), 'timed out waiting for herd alert email delivery')
  return answer
}

assert.equal((await submit('/api/dashboard/herds', { farm_id: farm.id, field_id: farm.fields[0]!, name: 'Ewes', species: 'sheep', head_count: 40 }, { token: owner.token })).status, 303)
const id = Number((await db.selectFrom('herds').select(['id']).where('farm_id', '=', farm.id).executeTakeFirst())!.id)
assert.deepEqual(await herdOf(id), { head: 40, expected: 40, name: 'Ewes' })

// Two short: the expected number stands, and the owner, who was not there, hears of it.
const short = await countAs(helper.token, id, { head: 38 })
assert.deepEqual(await short.json(), { ok: true, id, head: 38, expected: 40, missing: 2 })
assert.deepEqual(await herdOf(id), { head: 38, expected: 40, name: 'Ewes' })
assert.equal(missingMails().length, 1)
assert.equal(String(missingMails()[0]!.to), owner.email)
assert(String(missingMails()[0]!.text).includes('38 of 40'))

// Counting the same number again that day is no second alarm; one fewer is.
await countAs(helper.token, id, { head: 38 })
assert.equal(missingMails().length, 1)
await countAs(helper.token, id, { head: 37 })
assert.equal(missingMails().length, 2)
// The owner needs no email about a count they made.
await countAs(owner.token, id, { head: 36 })
assert.equal(missingMails().length, 2)

const page = await renderPage('dashboard/fields', { token: owner.token, query: `farm=${farm.id}` })
assert(page.includes('4 animals are missing.') && page.includes('(36 of 40)'), 'the page says how many are missing')

// Renaming the herd repeats the number it shows, and does not write the missing ones off.
assert.equal((await submit(`/api/dashboard/herds/${id}`, { farm_id: farm.id, name: 'Hill ewes', head_count: 36 }, { token: owner.token })).status, 303)
assert.deepEqual(await herdOf(id), { head: 36, expected: 40, name: 'Hill ewes' })

// None found is a count; then they are sold, then lambs are born, then the size is put right by hand.
await countAs(owner.token, id, { head: 0 })
assert.deepEqual(await herdOf(id), { head: 0, expected: 40, name: 'Hill ewes' })
assert.deepEqual(await (await countAs(owner.token, id, { head: 35, settled: 1 })).json(), { ok: true, id, head: 35, expected: 35, missing: 0 })
await countAs(owner.token, id, { head: 39 })
assert.deepEqual(await herdOf(id), { head: 39, expected: 39, name: 'Hill ewes' })
await submit(`/api/dashboard/herds/${id}`, { farm_id: farm.id, head_count: 50 }, { token: owner.token })
assert.deepEqual(await herdOf(id), { head: 50, expected: 50, name: 'Hill ewes' })

const history = (await herdCountHistory(farm.id, 20)).get(id)!
assert.deepEqual(history.map(entry => [entry.source, entry.head, entry.expected]), [
  ['size', 50, 50],
  ['count', 39, 39],
  ['count', 35, 40],
  ['count', 0, 40],
  ['count', 36, 40],
  ['count', 37, 40],
  ['count', 38, 40],
  ['count', 38, 40],
  ['size', 40, 40],
])
assert.equal((await herdCountHistory(farm.id, 3)).get(id)!.length, 3)

for (const head of ['', '-1', '2.5', 'many', '100001'])
  assert.equal((await countAs(owner.token, id, { head })).status, 422, `"${head}" is no count`)
await db.updateTable('herds').set({ status: 'moving' }).where('id', '=', id).execute()
assert.equal((await countAs(owner.token, id, { head: 50 })).status, 409, 'a herd on a drive is recounted where the drive is closed')
await db.updateTable('herds').set({ status: 'archived' }).where('id', '=', id).execute()
assert.equal((await countAs(owner.token, id, { head: 50 })).status, 409)
assert.equal((await herdCountHistory(farm.id, 20)).get(id)!.length, 9, 'refused counts leave no trace')

console.log(JSON.stringify({ oracle: 'herd-counts' }))
