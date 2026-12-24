import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { managedCapabilities } from '../../app/Support/capabilities'
import { dashboardFor, flightsFor } from '../../app/Support/dashboard'
import { flightMonths, openCounts } from '../../app/Support/insights'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

// A holding with two fields and a known flight and finding history, next to a
// neighbour whose rows must never be counted.
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Owner', 'owner@farm.test', 'x'), (2, 'Neighbour', 'neighbour@farm.test', 'x');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, 2, 'Next door', 'next-door');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Long acre', 'long-acre', 'wheat', 12), (2, 1, 'Brook meadow', 'brook', 'grass', 4), (3, 2, 'Their field', 'theirs', 'maize', 30);
  INSERT INTO drones(id, farm_id, callsign, model, payload) VALUES (1, 1, 'OF-1', 'M3', 'rgb'), (2, 2, 'OF-2', 'M3', 'rgb');
  INSERT INTO missions(id, farm_id, field_id, drone_id, purpose, status, flown_at, hectares_covered) VALUES
    (1, 1, 1, 1, 'scouting', 'complete', '2026-05-01 06:00:00', 12),
    (2, 1, 1, 1, 'scouting', 'complete', '2026-06-10 06:00:00', 12),
    (3, 1, 2, 1, 'scouting', 'complete', '2026-04-02 06:00:00', 4),
    (4, 1, 1, 1, 'scouting', 'scheduled', NULL, 0),
    (5, 2, 3, 2, 'scouting', 'complete', '2026-07-01 06:00:00', 30);
`)
const detect = seed.query(`INSERT INTO detections (farm_id, mission_id, field_id, kind, label) VALUES (?, ?, ?, 'weed', 'Thistle')`)
for (const [farm, mission, field, count] of [[1, 1, 1, 3], [1, 2, 1, 2], [1, 3, 2, 1], [2, 5, 3, 7]] as const) {
  for (let i = 0; i < count; i++)
    detect.run(farm, mission, field)
}
// This year one spray over most of Long acre and one nitrogen dressing on Brook
// meadow, each confirmed against its map.
const appliedAt = new Date(Date.now() - 60_000).toISOString()
seed.exec(`
  INSERT INTO treatment_maps(id, farm_id, mission_id, field_id, product, status, treated_hectares) VALUES
    (1, 1, 1, 1, 'Herbicide', 'applied', 10), (2, 1, 3, 2, 'Nitrogen', 'applied', 4);
  INSERT INTO confirmed_applications(lockout_id, farm_id, field_id, treatment_map_id, applied_at, recorded_at, operator_id, evidence) VALUES
    ('spray-1', 1, 1, 1, '${appliedAt}', '${appliedAt}', 1, '{"treatedHectares":10,"rateLPerHa":1.2}'),
    ('N:2', 1, 2, 2, '${appliedAt}', '${appliedAt}', 1, '{"treatedHectares":4,"rateKgNHa":50,"unit":"kg_n_ha"}');
`)
seed.close()

const board = await dashboardFor(1)
assert.equal(board.totals.treatedHectares, 10, 'the spray is counted and the nitrogen dressing is not, as in the holding report')
assert.equal(board.totals.uniqueCoveredHectares, 10)
assert.equal(board.farm?.name, 'Home farm')
assert.equal(board.totals.detections, 6, 'findings are counted across the holding only')
const byName = new Map(board.fields.map(field => [field.name, field]))
assert.equal(byName.get('Long acre')?.detections, 5)
assert.equal(byName.get('Long acre')?.lastFlown, '2026-06-10', 'last flown is the newest completed flight')
assert.equal(byName.get('Brook meadow')?.detections, 1)
assert.equal(byName.get('Brook meadow')?.lastFlown, '2026-04-02')
assert.deepEqual(board.flights.map(flight => flight.detections), [0, 2, 3, 1], 'each recent flight carries its own findings, by the day it was flown')

const flights = await flightsFor(1)
assert.deepEqual(flights.map(flight => [flight.id, flight.detections]), [[4, 0], [3, 1], [2, 2], [1, 3]])

// The charts count the same rows: this holding's, on the fields a person may read.
const sum = (rows: Array<{ count: number }>) => rows.reduce((total, row) => total + row.count, 0)
assert.equal(sum(await openCounts(1)), 6)
assert.equal(sum(await openCounts(1, [2])), 1)
assert.deepEqual(await openCounts(1, []), [])
assert.equal(sum(await openCounts(1, [3])), 0, 'a neighbour\'s field is never counted')
const months = await flightMonths(1, null, new Date('2026-07-15T00:00:00Z'))
assert.equal(months.length, 12)
assert.deepEqual(months.filter(month => month.flights).map(month => [month.month, month.flights, month.hectares, month.height]), [['2026-04', 1, 4, 100], ['2026-05', 1, 12, 100], ['2026-06', 1, 12, 100]])
assert.equal((await flightMonths(1, [], new Date('2026-07-15T00:00:00Z'))).some(month => month.flights), false)

const groups = await managedCapabilities(1)
assert(groups.length > 0, 'the capability list is built for the holding')

console.log(JSON.stringify({ oracle: 'dashboard-aggregates', totals: board.totals.detections, flights: flights.length }))
