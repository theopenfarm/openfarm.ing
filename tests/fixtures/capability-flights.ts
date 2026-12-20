import type { Job } from '@stacksjs/queue'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import ScheduleCapabilityFlights, { planCapabilityFlights } from '../../app/Jobs/ScheduleCapabilityFlights'
import { getScheduledJobHeartbeats } from '../../app/Support/notifications/dispatcher'
import { setHoldingFeaturePolicy } from '../../app/Support/security/feature-killswitch'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

/**
 * The daily schedule, run on chosen days. Holding 1 has two active fields and
 * a fallow one; holding 2 is deleted; holding 3 has automated dispatch
 * switched off. Each capability below exercises one rule of the schedule.
 */
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO farms(id, name, slug, deleted_at) VALUES (1, 'Home', 'home', NULL), (2, 'Sold', 'sold', '2026-01-01 00:00:00'), (3, 'Paused', 'paused', NULL);
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, status) VALUES
    (1, 1, 'North', 'north', 'wheat', 10, 'active'),
    (2, 1, 'South', 'south', 'wheat', 8, 'active'),
    (3, 1, 'Fallow', 'fallow', 'grass', 4, 'fallow'),
    (4, 2, 'Sold field', 'sold-field', 'wheat', 5, 'active'),
    (5, 3, 'Paused field', 'paused-field', 'wheat', 5, 'active');
  INSERT INTO farm_capabilities(id, farm_id, field_id, feature_slug, status, cadence_days) VALUES
    (1, 1, NULL, 'pest-monitoring', 'active', 14),
    (2, 1, NULL, 'targeted-weed-control', 'active', 14),
    (3, 1, NULL, 'frost-protection', 'active', 14),
    (4, 1, NULL, 'field-mapping', 'active', 30),
    (5, 1, 2, 'field-mapping', 'paused', 30),
    (6, 1, NULL, 'automated-herding', 'active', 14),
    (7, 2, NULL, 'pest-monitoring', 'active', 14),
    (8, 3, NULL, 'pest-monitoring', 'active', 14);
  INSERT INTO missions(farm_id, field_id, purpose, status, flown_at) VALUES
    (1, 1, 'pest-monitoring', 'complete', '2026-07-10 06:00:00'),
    (1, 1, 'targeted-weed-control', 'scheduled', NULL);
`)
setHoldingFeaturePolicy('automated_flight_dispatch', { holdingId: 3, enabled: false })

const scheduled = () => seed.query(`SELECT farm_id, field_id, purpose FROM missions WHERE status = 'scheduled' ORDER BY farm_id, field_id, purpose`).all() as { farm_id: number, field_id: number, purpose: string }[]
const keys = () => scheduled().map(row => `${row.farm_id}:${row.field_id}:${row.purpose}`)

// 15 July. Pest monitoring is due on South (never flown), not on North (flown
// five days ago). Weed control is due on South; North already has one booked.
// Frost protection is out of season. Field mapping covers North only, because
// South's own scope for it is paused. Herding is never booked as a flight. The
// fallow field, the deleted holding and the switched-off one get nothing.
const july15 = new Date('2026-07-15T04:00:00Z')
const first = await planCapabilityFlights(july15)
assert.deepEqual(first, { created: 3, errors: 0 })
assert.deepEqual(keys(), ['1:1:field-mapping', '1:1:targeted-weed-control', '1:2:pest-monitoring', '1:2:targeted-weed-control'])
const stamped = seed.query(`SELECT id, last_scheduled_at FROM farm_capabilities WHERE last_scheduled_at IS NOT NULL ORDER BY id`).all() as { id: number, last_scheduled_at: string }[]
assert.deepEqual(stamped.map(row => row.id), [1, 2, 4], 'only the capabilities that booked a flight are stamped')
assert(stamped.every(row => row.last_scheduled_at === july15.toISOString()), 'stamped with the run\'s clock, not the machine\'s')

// The same day again books nothing: every due flight is already booked.
assert.deepEqual(await planCapabilityFlights(july15), { created: 0, errors: 0 })

// The booked flights are flown on the 15th. On the 20th nothing is due yet;
// on the 24th North's pest monitoring is (flown on the 10th, every 14 days).
seed.exec(`UPDATE missions SET status = 'complete', flown_at = '2026-07-15 06:00:00' WHERE status = 'scheduled'`)
assert.deepEqual(await planCapabilityFlights(new Date('2026-07-20T04:00:00Z')), { created: 0, errors: 0 })
assert.deepEqual(await planCapabilityFlights(new Date('2026-07-24T04:00:00Z')), { created: 1, errors: 0 })
assert.deepEqual(keys(), ['1:1:pest-monitoring'])

// In December weed control is out of season, however long since its last
// flight; the year-round capabilities are booked as usual.
seed.exec(`UPDATE missions SET status = 'complete', flown_at = '2026-07-24 06:00:00' WHERE status = 'scheduled'`)
const december = await planCapabilityFlights(new Date('2026-12-01T04:00:00Z'))
assert.deepEqual(keys(), ['1:1:field-mapping', '1:1:pest-monitoring', '1:2:pest-monitoring'], 'December books no weed control')
assert.equal(december.created, 3)

// The queued job runs the same schedule on today's date and reports it.
seed.exec(`UPDATE missions SET status = 'complete', flown_at = '2026-12-01 06:00:00' WHERE status = 'scheduled'`)
const job = ScheduleCapabilityFlights as unknown as Job
await (job.handle as (payload?: unknown) => Promise<unknown>).call(job, undefined)
const beat = getScheduledJobHeartbeats().find(entry => entry.jobName === 'ScheduleCapabilityFlights')
assert.equal(beat?.status, 'ok', 'the job records a healthy heartbeat')
assert.match(String(beat?.detail), /^\d+ flights planned$/)

seed.close()
console.log(JSON.stringify({ oracle: 'capability-flights', days: 5, rules: ['cadence', 'already-booked', 'season', 'field-override', 'non-scheduled', 'fallow', 'deleted-holding', 'killswitch', 'stamp-clock'] }))
