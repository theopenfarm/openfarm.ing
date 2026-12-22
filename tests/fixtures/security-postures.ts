import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import CheckSecurityExpiries from '../../app/Jobs/CheckSecurityExpiries'
import RunSecurityReadinessDrill from '../../app/Jobs/RunSecurityReadinessDrill'
import { liveHoldings } from '../../app/Support/holdings'
import { securityOverviewFor, securityPostures, securitySummaryFor } from '../../app/Support/security/incidents'
import { auditSecurityExpiries } from '../../app/Support/security/insurance'
import { measuredReadiness } from '../../app/Support/security/measured-readiness'

async function run<T>(job: { handle?: unknown }): Promise<T> {
  assert.equal(typeof job.handle, 'function')
  return await (job.handle as () => Promise<T>).call(job)
}

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

const now = new Date()
const days = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString()
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Owner', 'owner@farm.test', 'x');
  INSERT INTO farms(id, user_id, name, slug, deleted_at) VALUES
    (1, 1, 'Guarded', 'guarded', NULL),
    (2, 1, 'Unguarded', 'unguarded', NULL),
    (3, 1, 'Sold', 'sold', '2026-01-01T00:00:00.000Z'),
    (4, NULL, 'Permit only', 'permit-only', NULL);
  INSERT INTO security_sensors(farm_id, name, kind, zone_label, status, transport, battery_percent, last_heartbeat_at) VALUES
    (1, 'Gate', 'gate_contact', 'Yard', 'online', 'poe', 10, '${days(0)}'),
    (1, 'Lane', 'thermal_camera', 'Lane', 'offline', 'poe', 90, '${days(0)}'),
    (1, 'Shed', 'thermal_camera', 'Yard', 'online', 'poe', 90, NULL),
    (3, 'Gone', 'thermal_camera', 'Yard', 'offline', 'poe', 5, '${days(0)}');
  INSERT INTO security_permits(id, farm_id, sora_expires_at, gdpr_signage_verified_at, superseded_by_id) VALUES
    (1, 1, '${days(-3)}', NULL, 2),
    (2, 1, '${days(5)}', '${days(-1)}', NULL),
    (3, 4, '${days(20)}', NULL, NULL),
    (4, 3, '${days(-1)}', NULL, NULL);
`)
seed.close()

// 1. The jobs walk live holdings only, with the columns they need.
assert.deepEqual((await liveHoldings()).map(h => [h.id, h.userId]), [[1, 1], [2, 1], [4, null]], 'a deleted holding is not walked')

// 2. One read gives each live holding with a sensor or a current permit the same
// sensors and permit dates the console overview has.
const postures = await securityPostures()
assert.deepEqual([...postures.keys()], [1, 4], 'holdings with neither sensors nor a permit, and deleted ones, are left out')
const guarded = await securityOverviewFor(1, now)
assert.deepEqual(postures.get(1)!.sensors, guarded.sensors, 'the sensors match the overview')
assert.equal(postures.get(1)!.permit.soraExpiresAt, guarded.permit.soraExpiresAt, 'the current permit, not the superseded one')
assert.equal(postures.get(1)!.permit.gdprSignageVerifiedAt, guarded.permit.gdprSignageVerifiedAt)
assert.deepEqual(auditSecurityExpiries(postures.get(1)!, now), auditSecurityExpiries(guarded, now), 'and audit the same')
assert.deepEqual(measuredReadiness(postures.get(1)!, now).missing, measuredReadiness(guarded, now).missing, 'and drill the same')
assert.deepEqual(postures.get(4)!.sensors, [], 'a permit alone still counts')

// 3. The summary carries the overview's figures without its incidents.
const summary = await securitySummaryFor(1)
assert.deepEqual(summary, { mode: guarded.mode, openIncidents: guarded.metrics.openIncidents, sensorsOnline: guarded.metrics.sensorsOnline, sensorsTotal: guarded.metrics.sensorsTotal })
assert.deepEqual([summary.sensorsOnline, summary.sensorsTotal], [1, 3], 'a sensor never heard from is not online')

// 4. The jobs report what they measured: on the guarded holding the permit
// expiring in five days, the offline lane camera and the flat gate battery (all
// critical), and next door a permit with twenty days left; and no holding can
// be scored, so none is reported degraded.
const expiries = await run<{ totalWarnings: number, criticalCount: number, holdingsAudited: number, emails: number }>(CheckSecurityExpiries)
assert.deepEqual(expiries, { totalWarnings: 4, criticalCount: 3, holdingsAudited: 2, emails: 1 }, 'only the holding with an owner has somebody to tell')
const drill = await run<{ readyCount: number, degradedCount: number, unmeasuredCount: number }>(RunSecurityReadinessDrill)
assert.deepEqual(drill, { readyCount: 0, degradedCount: 0, unmeasuredCount: 2 })

console.log(JSON.stringify({ oracle: 'security-postures', holdings: postures.size, expiries: expiries.totalWarnings }))
