import type { Job } from '@stacksjs/queue'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { readFileSync } from 'node:fs'
import { database } from '@stacksjs/config'
import PlanHerdMoves from '../../app/Jobs/PlanHerdMoves'
import { abortMove, movesFor, systemAbortReason } from '../../app/Support/herding/moves'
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
// The Ewes' block has its own row, which governs them; the Hoggs fall under
// the holding-wide row. Each row that planned a move is stamped.
assert.deepEqual(stamped(), [1, 2], 'each governing row that planned is stamped')

// A second run finds both mobs with a move in hand and plans nothing more.
await run(PlanHerdMoves)
assert.deepEqual(moves(), first)

// The dashboard describes each route from what the planner recorded, not from
// the stored English summary: one recorded gate, two blocks, and whether a
// hazard lies along the corridor.
const listed = await movesFor(1)
assert.equal(listed.length, 2)
for (const move of listed) {
  const route = move.route as { hops: number, blocks: number, gateAssumed: boolean, clearanceM?: number | null }
  assert.equal(route.hops, 1)
  assert.equal(route.blocks, 2)
  assert.equal(route.gateAssumed, false, 'planned through the surveyed gate')
  assert.ok(route.clearanceM !== undefined, 'a new plan records its clearance')
  assert.ok(route.clearanceM === null || route.clearanceM > 0)
}

// Stopping a move with no reason stores the code the page translates.
const ewesMove = db.query('SELECT id FROM herd_moves WHERE herd_id = 1').get() as { id: number }
db.query('UPDATE herd_moves SET status = \'authorised\' WHERE id = ?').run(ewesMove.id)
const stopped = await abortMove(1, ewesMove.id, '')
assert.equal(stopped.ok, true)
const stoppedListed = (await movesFor(1)).find(move => move.id === ewesMove.id)!
assert.equal(stoppedListed.abortReason, 'stopped_manually')
assert.equal(systemAbortReason(stoppedListed.abortReason), 'stopped_manually')
assert.equal(systemAbortReason('The gate was chained shut.'), null, 'a typed reason is shown as written')

// Moves stopped before the codes carry the English sentence; the migration
// rewrites those and leaves a typed reason alone.
const hoggsMove = db.query('SELECT id FROM herd_moves WHERE herd_id = 2').get() as { id: number }
db.query('UPDATE herd_moves SET status = \'aborted\', abort_reason = ? WHERE id = ?').run('Missing animals. Location reconciliation required.', hoggsMove.id)
db.query('UPDATE herd_moves SET abort_reason = ? WHERE id = ?').run('Stopped from the dashboard.', ewesMove.id)
db.exec(readFileSync('database/migrations/0000000206-code-system-herd-move-abort-reasons.sql', 'utf8'))
const reasons = () => db.query('SELECT abort_reason FROM herd_moves ORDER BY herd_id').all().map((row: any) => row.abort_reason)
assert.deepEqual(reasons(), ['stopped_manually', 'animals_missing'])
db.query('UPDATE herd_moves SET abort_reason = ? WHERE id = ?').run('The gate was chained shut.', ewesMove.id)
db.exec(readFileSync('database/migrations/0000000206-code-system-herd-move-abort-reasons.sql', 'utf8'))
assert.deepEqual(reasons(), ['The gate was chained shut.', 'animals_missing'])

// A second holding. The Rams' block has its own paused row, which governs it
// over the holding-wide active one, so they get no move. The Wethers' first
// gate leads to a block with no boundary, which planMove refuses; the planner
// goes on to the next gate rather than leaving them unplanned.
db.exec(`
  INSERT INTO farms(id, name, slug) VALUES (2, 'Dale farm', 'dale-farm');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, boundary, gates) VALUES
    (11, 2, 'Fold', 'fold', 'grass', 4, '[[0,0],[0.5,0],[0.5,0.5],[0,0.5]]', '[{"toFieldId":12,"x":0.5,"y":0.25},{"toFieldId":13,"x":0.25,"y":0.5}]'),
    (12, 2, 'Unmapped', 'unmapped', 'grass', 4, NULL, '[]'),
    (13, 2, 'Lea', 'lea', 'grass', 4, '[[0,0.5],[0.5,0.5],[0.5,1],[0,1]]', '[{"toFieldId":11,"x":0.25,"y":0.5}]'),
    (14, 2, 'Ram park', 'ram-park', 'grass', 4, '[[0.5,0.5],[1,0.5],[1,1],[0.5,1]]', '[{"toFieldId":15,"x":1,"y":0.75}]'),
    (15, 2, 'Outbye', 'outbye', 'grass', 4, '[[1,0.5],[1.5,0.5],[1.5,1],[1,1]]', '[{"toFieldId":14,"x":1,"y":0.75}]');
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES
    (11, 2, 11, 'Wethers', 'wethers', 25), (12, 2, 14, 'Rams', 'rams', 6);
  INSERT INTO farm_capabilities(id, farm_id, feature_slug, status, field_id) VALUES
    (11, 2, 'automated-herding', 'active', NULL),
    (12, 2, 'automated-herding', 'paused', 14);
`)
setHoldingFeaturePolicy('autonomous_herding', { holdingId: 2, enabled: true })
await run(PlanHerdMoves)
const dale = db.query('SELECT herd_id, to_field_id FROM herd_moves WHERE farm_id = 2 ORDER BY herd_id').all() as Array<{ herd_id: number, to_field_id: number }>
assert.deepEqual(dale, [{ herd_id: 11, to_field_id: 13 }], 'the Wethers go to the next block when the first is refused, and the paused Ram park plans nothing')

db.close()
console.log(JSON.stringify({ oracle: 'plan-herd-moves', planned: first.length, oneMovePerMob: true, throughSurveyedGates: true, rerunPlansNothing: true, routeIsData: true, abortReasonsAreCodes: true, fieldScopeGoverns: true, triesNextBlock: true }))
