import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { beforeIdFromUrl, detectionsFor, detectionTotals, everyDetectionFor, flightsFor, flightTotals, pageFromUrl } from '../../app/Support/dashboard'
import { everyMoveFor, everyMoveRowFor, movesFor } from '../../app/Support/herding/moves'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

/**
 * A holding with more flights, detections and herd moves than any page or
 * export read holds. The lists must reach every row a page at a time, the
 * counts must cover every row, and an export must be complete.
 */
const FLIGHTS = 520
const DETECTIONS = 640
const MOVES = 510
const SEVERITIES = ['low', 'medium', 'high'] as const
const STATES = ['open', 'review', 'treated', 'dismissed', 'confirmed'] as const

const db = new Database(privateDatabase, { readwrite: true })
db.exec(`
  INSERT INTO farms(id, name, slug) VALUES (1, 'Big farm', 'big-farm'), (2, 'Neighbour', 'neighbour');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES
    (1, 1, 'North', 'north', 'wheat', 10), (2, 1, 'South', 'south', 'wheat', 10), (3, 2, 'Theirs', 'theirs', 'wheat', 10);
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES (1, 1, 1, 'Ewes', 'ewes', 40);
`)
const insertMission = db.prepare('INSERT INTO missions(id, farm_id, field_id, purpose, status, hectares_covered) VALUES (?, ?, ?, ?, ?, ?)')
const insertDetection = db.prepare('INSERT INTO detections(id, farm_id, mission_id, field_id, kind, label, severity, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
const insertMove = db.prepare('INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, status) VALUES (?, 1, 1, 1, 2, ?)')
db.transaction(() => {
  // A field holds one scheduled flight per purpose, so each scheduled one gets its own.
  for (let id = 1; id <= FLIGHTS; id++) {
    const scheduled = id % 10 === 0
    insertMission.run(id, 1, id % 2 === 0 ? 2 : 1, scheduled ? `pass-${id}` : 'targeted-weed-control', scheduled ? 'scheduled' : id % 7 === 0 ? 'cancelled' : 'complete', 2.5)
  }
  // The neighbour's flight and finding must never be counted here.
  insertMission.run(FLIGHTS + 1, 2, 3, 'targeted-weed-control', 'complete', 99)
  for (let id = 1; id <= DETECTIONS; id++) {
    const mission = (id % FLIGHTS) + 1
    insertDetection.run(id, 1, mission, mission % 2 === 0 ? 2 : 1, 'weed', 'Blackgrass', SEVERITIES[id % 3]!, STATES[id % 5]!)
  }
  insertDetection.run(DETECTIONS + 1, 2, FLIGHTS + 1, 3, 'weed', 'Blackgrass', 'high', 'open')
  for (let id = 1; id <= MOVES; id++)
    insertMove.run(id, id % 3 === 0 ? 'aborted' : 'complete')
})()

const rows = <T>(sql: string, ...params: (number | string)[]) => db.query(sql).all(...params) as T[]
const ids = (list: { id: number }[]) => list.map(row => row.id)
const resolvedStates = "('treated', 'dismissed')"
const expectedOpen = rows<{ id: number }>(`SELECT d.id FROM detections d JOIN missions m ON m.id = d.mission_id WHERE m.farm_id = 1 AND d.status NOT IN ${resolvedStates} ORDER BY d.id DESC`).map(r => r.id)
const expectedResolved = rows<{ id: number }>(`SELECT d.id FROM detections d JOIN missions m ON m.id = d.mission_id WHERE m.farm_id = 1 AND d.status IN ${resolvedStates} ORDER BY d.id DESC`).map(r => r.id)

// Counts cover every row on the holding, and only this holding.
const detectionCounts = await detectionTotals(1)
assert.equal(detectionCounts.open, expectedOpen.length)
assert.equal(detectionCounts.resolved, expectedResolved.length)
assert.equal(detectionCounts.highOpen, rows(`SELECT d.id FROM detections d JOIN missions m ON m.id = d.mission_id WHERE m.farm_id = 1 AND d.status NOT IN ${resolvedStates} AND d.severity = 'high'`).length)
const flightCounts = await flightTotals(1)
const complete = rows<{ id: number }>(`SELECT id FROM missions WHERE farm_id = 1 AND status = 'complete'`).length
assert.equal(flightCounts.scheduled, FLIGHTS / 10)
// One that was cancelled, or failed before it took off, never flew.
const tookOff = `(status IN ('flying', 'processing', 'complete') OR (status = 'failed' AND flown_at IS NOT NULL))`
const flownCount = (where = '1 = 1') => rows(`SELECT id FROM missions WHERE farm_id = 1 AND ${tookOff} AND ${where}`).length
assert(flownCount() < FLIGHTS - FLIGHTS / 10)
assert.equal(flightCounts.flown, flownCount())
assert.equal(flightCounts.completed, complete)
assert.equal(flightCounts.completedHectares, complete * 2.5, 'billing counts every completed flight')
assert.equal(flightCounts.flownDetections, rows(`SELECT d.id FROM detections d JOIN missions m ON m.id = d.mission_id WHERE m.farm_id = 1 AND m.id IN (SELECT id FROM missions WHERE ${tookOff})`).length)

// A team member scoped to one field counts that field only.
const northOnly = await detectionTotals(1, [1])
assert.equal(northOnly.open + northOnly.resolved, rows(`SELECT id FROM detections WHERE field_id = 1`).length)
assert.equal((await flightTotals(1, [1])).flown, flownCount('field_id = 1'))

// The work queue: worst first, and page after page reaches every open
// detection exactly once, however old.
const queue: { id: number, severity: string }[] = []
for (let offset = 0; ; offset += 250) {
  const page = await detectionsFor(1, 250, null, { state: 'open', worstFirst: true, offset })
  queue.push(...page)
  if (page.length < 250)
    break
}
assert.deepEqual(ids(queue).sort((a, b) => b - a), expectedOpen, 'the queue reaches every open detection once')
const ranks = queue.map(d => ({ high: 0, medium: 1, low: 2 })[d.severity as 'high'] ?? 3)
assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), 'the worst come first across pages')

// Resolved detections and flown flights, newest first by keyset.
const resolved: { id: number }[] = []
for (let before: number | undefined; ;) {
  const page = await detectionsFor(1, 100, null, { state: 'resolved', beforeId: before })
  resolved.push(...page)
  if (page.length < 100)
    break
  before = page[page.length - 1]!.id
}
assert.deepEqual(ids(resolved), expectedResolved)
const flown = await flightsFor(1, 1000, null, { status: 'flown' })
assert.equal(flown.length, flightCounts.flown)
assert(flown.every(f => f.status !== 'scheduled' && f.status !== 'cancelled'))
const notFlown = await flightsFor(1, 1000, null, { status: 'not_flown' })
assert.equal(notFlown.length + flown.length + flightCounts.scheduled, FLIGHTS, 'every flight is in exactly one list')
assert(notFlown.length > 0 && notFlown.every(f => f.status === 'cancelled'))
assert((await flightsFor(1, 1000, null, { status: 'scheduled' })).every(f => f.status === 'scheduled'))

// The newest findings come straight off the (farm_id, id) index: nothing reads
// and sorts every finding the holding ever had to show one page.
const statements: string[] = []
const prepare = Database.prototype.prepare
const query = Database.prototype.query
Database.prototype.prepare = function (this: Database, sql: string, ...rest: any[]) { statements.push(sql); return (prepare as any).call(this, sql, ...rest) } as any
Database.prototype.query = function (this: Database, sql: string, ...rest: any[]) { statements.push(sql); return (query as any).call(this, sql, ...rest) } as any
await detectionsFor(1, 51)
Database.prototype.prepare = prepare
Database.prototype.query = query
const listing = statements.find(sql => /from\W+detections/i.test(sql) && /order by/i.test(sql))
assert(listing, `the list's own query was seen among ${statements.length}`)
const plan = (db.query(`EXPLAIN QUERY PLAN ${listing}`).all(...Array.from({ length: (listing.match(/\?/g) ?? []).length }, () => 1)) as { detail: string }[]).map(step => step.detail)
assert(!plan.some(step => /TEMP B-TREE/.test(step)), `sorted by hand: ${plan.join('; ')}`)
assert(plan.some(step => step.includes('detections_farm_id_desc_idx')), plan.join('; '))

// Exports are complete, past any single read.
assert.equal((await everyDetectionFor(1)).length, DETECTIONS)
// A page falls back to showing none. An export that cannot be read says so.
db.run('ALTER TABLE detections RENAME TO detections_away')
assert.deepEqual(await detectionsFor(1), [])
await assert.rejects(everyDetectionFor(1))
db.run('ALTER TABLE detections_away RENAME TO detections')
assert.equal((await movesFor([1])).length, 200, 'the dashboard list stays bounded')
assert.deepEqual(ids((await everyMoveFor([1])) as { id: number }[]), Array.from({ length: MOVES }, (_, i) => MOVES - i), 'every move, newest first, once')
assert.deepEqual(ids((await everyMoveRowFor(1)) as unknown as { id: number }[]).map(Number), Array.from({ length: MOVES }, (_, i) => MOVES - i), 'the pasture register lists every move, once')

// The page reads its paging position from the URL, ignoring junk.
assert.equal(beforeIdFromUrl('/dashboard/flights?farm=1&before=42'), 42)
assert.equal(beforeIdFromUrl('/dashboard/flights?before=-3'), undefined)
assert.equal(beforeIdFromUrl('/dashboard/detections?resolved_before=7', 'resolved_before'), 7)
assert.equal(pageFromUrl('/dashboard/detections?open_page=3', 'open_page'), 3)
assert.equal(pageFromUrl('/dashboard/detections?open_page=abc', 'open_page'), 1)

db.close()
console.log(JSON.stringify({ oracle: 'dashboard-paging', flights: FLIGHTS, detections: DETECTIONS, moves: MOVES, queueComplete: true, exportsComplete: true }))
