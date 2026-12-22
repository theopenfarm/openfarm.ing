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

// 4. `buddy seed` hangs random rows off whichever farm it draws, the ownerless
//    demonstration farm included. A rerun clears everything on that farm apart
//    from its field and drone, and leaves an ordinary farm's identical rows alone.
function plant(db: Database, farmId: number, tag: string): void {
  db.query(`INSERT INTO fields (farm_id, name, slug, crop, hectares) VALUES (?, ?, ?, 'grass', 3)`).run(farmId, `Stray ${tag}`, `stray-${tag}`)
  const stray = db.query('SELECT id FROM fields WHERE slug = ?').get(`stray-${tag}`) as { id: number }
  db.query(`INSERT INTO drones (farm_id, callsign, model, payload) VALUES (?, ?, 'M3', 'rgb')`).run(farmId, `SEED-${tag}`)
  const drone = db.query('SELECT id FROM drones WHERE callsign = ?').get(`SEED-${tag}`) as { id: number }
  db.query(`INSERT INTO missions (farm_id, field_id, drone_id, purpose, status) VALUES (?, ?, ?, 'scouting', 'complete')`).run(farmId, stray.id, drone.id)
  const flight = db.query('SELECT id FROM missions WHERE field_id = ?').get(stray.id) as { id: number }
  db.query(`INSERT INTO detections (farm_id, mission_id, field_id, kind, label) VALUES (?, ?, ?, 'weed', 'Seeded')`).run(farmId, flight.id, stray.id)
  db.query(`INSERT INTO herds (farm_id, field_id, name, slug) VALUES (?, ?, ?, ?)`).run(farmId, stray.id, `Mob ${tag}`, `mob-${tag}`)
  const mob = db.query('SELECT id FROM herds WHERE slug = ?').get(`mob-${tag}`) as { id: number }
  db.query(`INSERT INTO herd_moves (farm_id, herd_id, from_field_id, to_field_id, reason, status) VALUES (?, ?, ?, ?, 'rotation', 'planned')`).run(farmId, mob.id, stray.id, stray.id)
  db.query(`INSERT INTO farm_capabilities (farm_id, feature_slug) VALUES (?, ?)`).run(farmId, features[0]!.slug)
  db.query(`INSERT INTO security_sensors (farm_id, field_id, name, kind) VALUES (?, ?, 'Gate', 'gate_contact')`).run(farmId, stray.id)
  db.query(`INSERT INTO security_incidents (farm_id, field_id, threat_kind) VALUES (?, ?, 'intruder')`).run(farmId, stray.id)
  db.query(`INSERT INTO perimeter_zones (farm_id, name) VALUES (?, 'Yard')`).run(farmId)
  db.query(`INSERT INTO security_permits (farm_id) VALUES (?)`).run(farmId)
  db.query(`INSERT INTO authorized_presences (farm_id, label, kind, identifier) VALUES (?, 'Vet', 'staff_fob', ?)`).run(farmId, `vet-${tag}`)
  db.query(`INSERT INTO survey_evidence (principal_id, farm_id, field_id, field_revision, attempt_sha256, source_sha256, verifier_sha256, status, verification_json) VALUES (1, ?, ?, 1, ?, 'b', 'c', 'completed', '{}')`).run(farmId, stray.id, `a-${tag}`)
  const evidence = db.query('SELECT id FROM survey_evidence WHERE attempt_sha256 = ?').get(`a-${tag}`) as { id: number }
  db.query(`INSERT INTO survey_evidence_files (evidence_id, relative_path, sha256, byte_length, content_base64) VALUES (?, 'a.tif', 'd', 1, 'AA==')`).run(evidence.id)
}
const FARM_TABLES = ['fields', 'drones', 'missions', 'herds', 'herd_moves', 'farm_capabilities', 'security_sensors', 'security_incidents', 'perimeter_zones', 'security_permits', 'authorized_presences', 'survey_evidence'] as const
function onFarm(farmId: number): Record<string, number> {
  const db = new Database(privateDatabase!, { readonly: true })
  const row = Object.fromEntries(FARM_TABLES.map(table => [table, Number((db.query(`SELECT count(*) AS n FROM ${table} WHERE farm_id = ?`).get(farmId) as { n: number }).n)]))
  row.evidenceFiles = Number((db.query('SELECT count(*) AS n FROM survey_evidence_files f JOIN survey_evidence e ON e.id = f.evidence_id WHERE e.farm_id = ?').get(farmId) as { n: number }).n)
  db.close()
  return row
}

const seeded = new Database(privateDatabase, { readwrite: true })
seeded.query(`INSERT INTO farms (name, slug) VALUES ('Ordinary farm', 'ordinary')`).run()
const ordinary = seeded.query(`SELECT id FROM farms WHERE slug = 'ordinary'`).get() as { id: number }
plant(seeded, farm.id, 'demo')
plant(seeded, ordinary.id, 'ordinary')
seeded.close()
const ordinaryBefore = onFarm(ordinary.id)
const demoPublished = { fields: 1, drones: 1, missions: 1, herds: 0, herd_moves: 0, farm_capabilities: 0, security_sensors: 0, security_incidents: 0, perimeter_zones: 0, security_permits: 0, authorized_presences: 0, survey_evidence: 0, evidenceFiles: 0 }
assert.notDeepEqual(onFarm(farm.id), demoPublished, 'the seeded rows landed on the demonstration farm')

const planted = onFarm(farm.id)
sync('--dry-run')
assert.deepEqual(onFarm(farm.id), planted, 'a dry run clears nothing')

sync()
assert.deepEqual(onFarm(farm.id), demoPublished, 'only the published field, drone and flight remain on the demonstration farm')
assert.deepEqual(onFarm(ordinary.id), ordinaryBefore, 'an ordinary farm keeps every row')
const third = counts()
assert.equal(third.detections - first.detections, 1, 'the demonstration flight is republished whole, and the ordinary farm keeps its detection')

const check = new Database(privateDatabase, { readonly: true })
assert.deepEqual(check.query('PRAGMA foreign_key_check').values(), [])
const strays = check.query(`SELECT count(*) AS n FROM detections WHERE label = 'Seeded'`).get() as { n: number }
assert.equal(strays.n, 1, 'the demonstration farm\'s seeded detection went with its flight')
// A map marked applied must have its recorded application, or the spray
// journal, holding report and digest refuse to export.
const unrecorded = check.query(`SELECT count(*) AS n FROM treatment_maps t LEFT JOIN confirmed_applications a ON a.treatment_map_id = t.id
  WHERE t.status = 'applied' AND a.id IS NULL`).get() as { n: number }
assert.equal(unrecorded.n, 0, 'the demonstration farm has no applied map without a recorded application')
check.close()
const { applicationHistory } = await import('../../app/Support/agronomy/applications')
const journal = await applicationHistory(Number(farm.id), 'Hofgut Lindenbach')
assert.ok(journal, 'the demonstration farm\'s spray journal exports')

console.log(JSON.stringify({ oracle: 'catalog-sync', dryRunWritesNothing: true, published: first, rerunReplacesChildren: true, demoFarmCleared: true, ordinaryFarmKept: true }))
