import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { authoriseMove, planMove } from '../../app/Support/herding/moves'
import { setHoldingFeaturePolicy } from '../../app/Support/security/feature-killswitch'
import { submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const db = new Database(privateDatabase, { readwrite: true })
db.exec(`
  INSERT INTO farms(id, name, slug, user_id) VALUES (1, 'Hill farm', 'hill-farm', ${owner.id});
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, status, boundary, gates) VALUES
    (1, 1, 'Top', 'top', 'grass', 4, 'active', '[[0,0],[1,0],[1,0.33],[0,0.33]]', '[{"toFieldId":2,"x":0.5,"y":0.33}]'),
    (2, 1, 'Middle', 'middle', 'grass', 4, 'active', '[[0,0.33],[1,0.33],[1,0.66],[0,0.66]]', '[{"toFieldId":1,"x":0.5,"y":0.33}]'),
    (3, 1, 'Old orchard', 'old-orchard', 'grass', 4, 'archived', '[[0,0.66],[1,0.66],[1,1],[0,1]]', '[]');
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES (1, 1, 1, 'Ewes', 'ewes', 40);
  INSERT INTO farm_capabilities(farm_id, feature_slug, status) VALUES (1, 'automated-herding', 'active');
`)
setHoldingFeaturePolicy('autonomous_herding', { holdingId: 1, enabled: true })
const herd = () => db.query('SELECT field_id, status, head_count FROM herds').get()
const page = (name = 'dashboard/herding') => renderPage(name, { token: owner.token, query: 'farm=1' })
const post = async (path: string, values: Record<string, string | number> = {}) =>
  (await submit(path, { farm_id: 1, ...values }, { token: owner.token })).headers.get('location')
const at = (answer: string) => `/dashboard/herding?${answer}&farm=1`

const mild = { temperatureC: 14, humidityPercent: 60, windSpeedMs: 3, windGustMs: 5, ground: 'dry' as const }
/** An authorised drive from where the herd stands onto `toFieldId`. */
async function authorised(toFieldId: number): Promise<number> {
  db.exec(`UPDATE herd_moves SET completed_at = '2020-01-01T00:00:00.000Z'`)
  const planned = await planMove({ farmId: 1, herdId: 1, toFieldId, reason: 'fence_breach', weather: mild })
  assert(planned.ok, planned.error ?? 'refused')
  const id = Number((planned.move as { id: number }).id)
  const allowed = await authoriseMove(1, id, owner.id, new Date(), mild)
  assert(allowed.ok, allowed.error ?? 'refused')
  return id
}

// Neither a flight nor a drive is offered on a field out of use.
assert(!(await page()).includes('Old orchard') && !(await page('dashboard/flights')).includes('Old orchard'))

// Started from the page, with the way to finish it, and not twice.
const first = await authorised(2)
assert((await page()).includes(`action="/api/herding/${first}/start"`))
assert.equal(await post(`/api/herding/${first}/start`), at('ok=started'))
assert.equal((herd() as { status: string }).status, 'moving')
assert.equal(await post(`/api/herding/${first}/start`), at('e=start'))
const flying = await page()
assert(flying.includes(`action="/api/herding/${first}/complete"`) && !flying.includes(`action="/api/herding/${first}/start"`))

// The finish needs every reading, and a count that adds up.
const readings = { drive_minutes: 9, closest_approach_m: 40, peak_mob_speed_ms: 1.1, peak_altitude_m: 60, peak_received_spl_db: 45, peak_distress: 0.2, ease_offs: 1 }
assert.equal(await post(`/api/herding/${first}/complete`, { head_after: 40, head_stragglers: 0 }), at('e=finish'))
assert.equal(await post(`/api/herding/${first}/complete`, { ...readings, head_after: 39, head_stragglers: 0 }), at('e=finish'))
assert.equal(await post(`/api/herding/${first}/complete`, { ...readings, head_after: 40, head_stragglers: 0 }), at('ok=finished'))
assert.deepEqual(herd(), { field_id: 2, status: 'grazing', head_count: 40 })
assert(!(await page()).includes('name="confirmed_head"'), 'nothing to count after a full arrival')

// A drive stopped part way: the page asks where the herd is, until somebody says.
const second = await authorised(1)
assert.equal(await post(`/api/herding/${second}/start`), at('ok=started'))
assert.equal(await post(`/api/herding/${second}/abort`), at('ok=aborted'))
assert((await page()).includes('name="confirmed_head"'))
assert.equal(await post(`/api/herding/${second}/complete`, { confirmed_field_id: 3, confirmed_head: 40 }), at('e=recount'))
assert.equal(await post(`/api/herding/${second}/complete`, { confirmed_field_id: 1, confirmed_head: 41 }), at('e=recount'))
assert.equal(await post(`/api/herding/${second}/complete`, { confirmed_field_id: 1, confirmed_head: 38 }), at('ok=recounted'))
assert.deepEqual(herd(), { field_id: 1, status: 'grazing', head_count: 38 })
assert(!(await page()).includes('name="confirmed_head"'))

// Animals missing at the end leave the herd to be counted the same way.
const third = await authorised(2)
assert.equal(await post(`/api/herding/${third}/start`), at('ok=started'))
assert.equal(await post(`/api/herding/${third}/complete`, { ...readings, head_after: 36, head_stragglers: 2 }), at('ok=finished_missing'))
assert((await page()).includes('name="confirmed_head"'))
db.close()

console.log(JSON.stringify({ oracle: 'drive-forms' }))
