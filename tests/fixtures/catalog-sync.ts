import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { features } from '../../app/Support/content/features'
import { useCases } from '../../app/Support/content/use-cases'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

function sync(...flags: string[]): string {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync', ...flags], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
  const output = result.stdout.toString() + result.stderr.toString()
  assert.equal(result.exitCode, 0, output.slice(-2000))
  return output
}
function counts() {
  const db = new Database(privateDatabase!, { readonly: true })
  const count = (table: string) => Number((db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n)
  const row = { features: count('features'), useCases: count('use_cases'), farms: count('farms'), missions: count('missions'), detections: count('detections'), treatmentMaps: count('treatment_maps'), herdMoves: count('herd_moves') }
  db.close()
  return row
}
const empty = { features: 0, useCases: 0, farms: 0, missions: 0, detections: 0, treatmentMaps: 0, herdMoves: 0 }

// 1. A dry run does everything and keeps nothing.
assert.deepEqual(counts(), empty)
assert.match(sync('--dry-run'), /Dry run: would publish/)
assert.deepEqual(counts(), empty, 'a dry run writes nothing')

// 2. A real run publishes the catalog and the demonstration flight.
sync()
const first = counts()
assert.equal(first.features, features.length)
assert.equal(first.useCases, useCases.length)
assert.deepEqual([first.farms, first.missions, first.treatmentMaps], [1, 1, 1])
assert(first.detections > 0)

// 3. A rerun replaces the flight's children, including a herd move on the demo farm.
const db = new Database(privateDatabase, { readwrite: true })
db.exec('PRAGMA foreign_keys = ON')
const farm = db.query(`SELECT id FROM farms WHERE slug = 'hofgut-lindenbach'`).get() as { id: number }
const field = db.query('SELECT id FROM fields WHERE farm_id = ?').get(farm.id) as { id: number }
const mission = db.query('SELECT id FROM missions WHERE farm_id = ?').get(farm.id) as { id: number }
db.query(`INSERT INTO herds (farm_id, field_id, name, slug, species, status) VALUES (?, ?, 'Demo mob', 'demo-mob', 'cattle', 'grazing')`).run(farm.id, field.id)
const herd = db.query(`SELECT id FROM herds WHERE slug = 'demo-mob'`).get() as { id: number }
db.query(`INSERT INTO herd_moves (farm_id, herd_id, mission_id, from_field_id, to_field_id, reason, status) VALUES (?, ?, ?, ?, ?, 'manual', 'complete')`).run(farm.id, herd.id, mission.id, field.id, field.id)
db.close()
sync()
const second = counts()
assert.deepEqual({ ...second, herdMoves: 0 }, { ...first, herdMoves: 0 }, 'a rerun republishes the same catalog and flight')
assert.equal(second.herdMoves, 0, 'children of the replaced flight are removed with it')

const check = new Database(privateDatabase, { readonly: true })
assert.deepEqual(check.query('PRAGMA foreign_key_check').values(), [])
check.close()

console.log(JSON.stringify({ oracle: 'catalog-sync', dryRunWritesNothing: true, published: first, rerunReplacesChildren: true }))
