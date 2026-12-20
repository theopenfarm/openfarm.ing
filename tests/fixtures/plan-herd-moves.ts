import type { Job } from '@stacksjs/queue'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import PlanHerdMoves from '../../app/Jobs/PlanHerdMoves'
import { setHoldingFeaturePolicy } from '../../app/Support/security/feature-killswitch'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

async function run(job: Job): Promise<void> {
  assert.equal(typeof job.handle, 'function', 'PlanHerdMoves carries an inline handler')
  await (job.handle as (payload?: unknown) => Promise<unknown>).call(job, undefined)
}

const db = new Database(privateDatabase, { readwrite: true })
db.exec(`
  INSERT INTO farms(id, name, slug) VALUES (1, 'Hill farm', 'hill-farm');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES
    (1, 1, 'Top', 'top', 'grass', 4), (2, 1, 'Middle', 'middle', 'grass', 4),
    (3, 1, 'Bottom', 'bottom', 'grass', 4), (4, 1, 'Burn', 'burn', 'grass', 4);
  -- Two columns of two blocks; each gate sits on the edge a pair shares.
  UPDATE fields SET boundary = '[[0,0],[0.5,0],[0.5,0.5],[0,0.5]]', gates = '[{"toFieldId":3,"x":0.25,"y":0.5}]' WHERE id = 1;
  UPDATE fields SET boundary = '[[0.5,0],[1,0],[1,0.5],[0.5,0.5]]', gates = '[{"toFieldId":4,"x":0.75,"y":0.5}]' WHERE id = 2;
  UPDATE fields SET boundary = '[[0,0.5],[0.5,0.5],[0.5,1],[0,1]]', gates = '[{"toFieldId":1,"x":0.25,"y":0.5}]' WHERE id = 3;
  UPDATE fields SET boundary = '[[0.5,0.5],[1,0.5],[1,1],[0.5,1]]', gates = '[{"toFieldId":2,"x":0.75,"y":0.5}]' WHERE id = 4;
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES
    (1, 1, 1, 'Ewes', 'ewes', 40), (2, 1, 2, 'Hoggs', 'hoggs', 30);
  INSERT INTO farm_capabilities(id, farm_id, feature_slug, status, field_id) VALUES
    (1, 1, 'automated-herding', 'active', NULL),
    (2, 1, 'automated-herding', 'active', 1);
`)
setHoldingFeaturePolicy('autonomous_herding', { holdingId: 1, enabled: true })

const moves = () => db.query('SELECT herd_id, from_field_id, to_field_id, status FROM herd_moves ORDER BY herd_id').all() as Array<{ herd_id: number, from_field_id: number, to_field_id: number, status: string }>
const stamped = () => db.query('SELECT id FROM farm_capabilities WHERE last_scheduled_at IS NOT NULL ORDER BY id').all().map((r: any) => Number(r.id))

// The farm-wide row and the row scoped to the Ewes' block both cover the Ewes,
// who must still get exactly one move, to a block nobody else is heading for.
await run(PlanHerdMoves)
const first = moves()
assert.deepEqual(first.map(m => [m.herd_id, m.from_field_id, m.status]), [[1, 1, 'planned'], [2, 2, 'planned']])
// Each block's surveyed gate leads to a free block: Top to Bottom, Middle to Burn.
assert.deepEqual(first.map(m => m.to_field_id), [3, 4], 'each mob goes through its own gate to a free block')
assert.deepEqual(stamped(), [1], 'only the row that planned is stamped')

// A second run finds both mobs with a move in hand and plans nothing more.
await run(PlanHerdMoves)
assert.deepEqual(moves(), first)

db.close()
console.log(JSON.stringify({ oracle: 'plan-herd-moves', planned: first.length, oneMovePerMob: true, throughSurveyedGates: true, rerunPlansNothing: true }))
