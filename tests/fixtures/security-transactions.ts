import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { listen } from '@stacksjs/events'
import { expireStaleMoves, startMove } from '../../app/Support/herding/moves'
import { emergencyHaltHolding, ingestSecurityTriggers, purgeExpiredIncidents, setIncidentLegalHold, setSecurityMode } from '../../app/Support/security/incidents'
import { SECURITY_GENESIS_HASH } from '../../app/Support/security/privacy'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Owner', 'owner@farm.test', 'x');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, NULL, 'Next door', 'next-door');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Paddock', 'paddock', 'grass', 8), (2, 2, 'Theirs', 'theirs', 'grass', 8);
  INSERT INTO drones(id, farm_id, callsign, model, payload) VALUES (1, 1, 'OF-1', 'M3', 'rgb'), (2, 2, 'OF-2', 'M3', 'rgb');
`)
const rows = (sql: string, ...params: (string | number | null)[]) => seed.query(sql).all(...params) as Record<string, unknown>[]

// 1. Each holding's incidents form their own hash chain, each link written in one transaction.
const signal = (zoneLabel: string) => ({ signals: [{ sensorName: 'Yard gate', kind: 'gate_contact' as const, zoneLabel, subject: 'human', confidence: 0.92 }] })
const now = new Date('2026-06-01T02:00:00Z')
const first = await ingestSecurityTriggers(1, signal('Yard'), now)
const second = await ingestSecurityTriggers(1, signal('Lane'), new Date(now.getTime() + 60_000))
const neighbour = await ingestSecurityTriggers(2, signal('Their yard'), now)
assert(first.ok && second.ok && neighbour.ok, 'incidents are recorded')
const chain = rows('SELECT id, farm_id, prev_hash, evidence_sha256 FROM security_incidents ORDER BY id')
assert.equal(chain.length, 3)
assert.equal(chain[0]!.prev_hash, SECURITY_GENESIS_HASH, 'the first incident starts the chain')
assert.equal(chain[1]!.prev_hash, chain[0]!.evidence_sha256, 'the next incident links to the previous one on the same holding')
assert.equal(chain[2]!.prev_hash, SECURITY_GENESIS_HASH, 'a neighbour starts its own chain')
// The incident handed back (and announced to listeners) is the stored model row.
assert.equal(Number(first.incident.id), Number(chain[0]!.id))
assert.equal(String(first.incident.evidence_sha256), chain[0]!.evidence_sha256)

// 2. Legal hold locks one incident; the retention purge skips it and purges the rest.
const firstId = Number(chain[0]!.id)
const held = await setIncidentLegalHold([1], firstId, true, 'POL-2026-17', 1, now)
assert(held.ok, 'the hold is recorded')
assert.equal((await setIncidentLegalHold([2], firstId, false, '', 1, now)).ok, false, 'another holding cannot release it')
const later = new Date(now.getTime() + 400 * 24 * 3_600_000)
const purge = await purgeExpiredIncidents(later)
assert.equal(purge.purged, 2)
assert.equal(purge.skippedLegalHold, 1)
const afterPurge = rows('SELECT id, purged_at, legal_hold, evidence_sha256 FROM security_incidents ORDER BY id')
assert.equal(afterPurge[0]!.purged_at, null, 'held evidence is kept')
assert(afterPurge[1]!.purged_at && afterPurge[2]!.purged_at, 'expired evidence is purged')
assert.equal(afterPurge[1]!.evidence_sha256, chain[1]!.evidence_sha256, 'purging keeps the chain hash')

// 3. The emergency halt stops everything live on the holding in one transaction, and nothing next door.
seed.exec(`
  INSERT INTO herds(id, farm_id, field_id, name, slug, species, status) VALUES (1, 1, 1, 'Mob', 'mob', 'cattle', 'moving'), (2, 2, 2, 'Their mob', 'their-mob', 'cattle', 'moving');
  INSERT INTO missions(id, farm_id, field_id, drone_id, purpose, status) VALUES (1, 1, 1, 1, 'scouting', 'scheduled'), (2, 2, 2, 2, 'scouting', 'scheduled'), (6, 1, 1, 1, 'automated-herding', 'flying');
  INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, reason, status, mission_id, started_at, drive_minutes) VALUES
    (1, 1, 1, 1, 1, 'manual', 'flying', 6, '2026-06-01T01:30:00.000Z', 12), (2, 2, 2, 2, 2, 'manual', 'flying', NULL, NULL, NULL);
  INSERT INTO farm_capabilities(farm_id, feature_slug, status) VALUES (1, 'automated-herding', 'active'), (2, 'automated-herding', 'active');
`)
const announced: Array<{ id: number, status: string, abort_reason: string }> = []
listen('herdmove:updated' as never, ((move: any) => { announced.push({ id: Number(move.id), status: String(move.status), abort_reason: String(move.abort_reason) }) }) as never)
const halt = await emergencyHaltHolding([1], 1, undefined, now)
assert(halt.ok)
assert.deepEqual([halt.abortedMoves, halt.cancelledFlights, halt.pausedCapabilities], [1, 2, 1])
assert.deepEqual(rows('SELECT status FROM herd_moves ORDER BY id').map(r => r.status), ['aborted', 'flying'])
// Stopped as a stop from the console is: its own code, outcome unknown, stamped.
const haltedMove = rows('SELECT abort_reason, drive_minutes, updated_at FROM herd_moves WHERE id = 1')[0]!
assert.deepEqual(haltedMove, { abort_reason: 'emergency_halt', drive_minutes: null, updated_at: now.toISOString() })
// The drive's own flight was in the air, so it failed; the scheduled one is cancelled.
assert.deepEqual(rows('SELECT id, status FROM missions ORDER BY id').map(r => [r.id, r.status]), [[1, 'cancelled'], [2, 'scheduled'], [6, 'failed']])
await new Promise(resolve => setTimeout(resolve, 0))
assert.deepEqual(announced, [{ id: 1, status: 'aborted', abort_reason: 'emergency_halt' }], 'the stopped move is announced, so its alert and webhooks fire')
assert.deepEqual(rows('SELECT status FROM farm_capabilities ORDER BY farm_id').map(r => r.status), ['paused', 'active'])
assert.deepEqual(rows('SELECT field_id FROM herds ORDER BY id').map(r => r.field_id), [null, 2], 'only this holding\'s moving herd is released from its field')

// 4. Authorised moves past their expiry lapse; others are left alone.
// A herd has at most one live move, so each pending move gets its own mob.
seed.exec(`
  INSERT INTO herds(id, farm_id, field_id, name, slug, species, status) VALUES (3, 1, 1, 'Ewes', 'ewes', 'sheep', 'grazing'), (4, 1, 1, 'Heifers', 'heifers', 'cattle', 'grazing'), (5, 2, 2, 'Their ewes', 'their-ewes', 'sheep', 'grazing');
  INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, reason, status, expires_at) VALUES
    (3, 1, 3, 1, 1, 'manual', 'authorised', '2026-06-01T01:00:00.000Z'),
    (4, 1, 4, 1, 1, 'manual', 'authorised', '2026-06-01T03:00:00.000Z'),
    (5, 2, 5, 2, 2, 'manual', 'authorised', '2026-06-01T01:00:00.000Z');
`)
assert.equal(await expireStaleMoves(1, now), 1)
assert.deepEqual(rows('SELECT id, status FROM herd_moves WHERE id >= 3 ORDER BY id').map(r => r.status), ['expired', 'authorised', 'authorised'])
// A lapsed move found when it is started expires as the sweep would: stamped and announced.
announced.length = 0
const lapsed = await startMove([2], 5, undefined, now)
assert(!lapsed.ok && lapsed.status === 409)
assert.deepEqual(rows('SELECT status, updated_at FROM herd_moves WHERE id = 5')[0], { status: 'expired', updated_at: now.toISOString() })
await new Promise(resolve => setTimeout(resolve, 0))
assert.deepEqual(announced.map(m => [m.id, m.status]), [[5, 'expired']], 'the lapsed move is announced')

// 5. Setting the mode on a holding with no zone yet creates one. A failure to
// store it is reported, never answered as a mode that was set.
seed.exec(`CREATE TRIGGER refuse_zone BEFORE INSERT ON perimeter_zones WHEN NEW.farm_id = 2 BEGIN SELECT RAISE(ABORT, 'refused by fixture'); END`)
await assert.rejects(setSecurityMode(2, 'night_armed'), /refused by fixture/, 'a zone that could not be stored is an error')
assert.equal(rows('SELECT COUNT(*) AS n FROM perimeter_zones WHERE farm_id = 2')[0]!.n, 0)
seed.exec(`DROP TRIGGER refuse_zone`)
assert.deepEqual(await setSecurityMode(2, 'night_armed'), { ok: true, mode: 'night_armed' })
assert.deepEqual(rows('SELECT security_mode FROM perimeter_zones WHERE farm_id = 2 AND superseded_by_id IS NULL').map(r => r.security_mode), ['night_armed'])

// 6. Changing the mode of an existing zone is announced with the mode it replaced, so the
// realtime stream and webhooks hear of it (a query-builder update skips the model observer).
const zoneEvents: Array<{ mode: string, previous: unknown, changed: unknown }> = []
listen('perimeterzone:updated' as never, ((zone: any) => { zoneEvents.push({ mode: String(zone.security_mode), previous: zone.previous_security_mode, changed: zone.mode_changed }) }) as never)
assert.deepEqual(await setSecurityMode(2, 'harvest_rush'), { ok: true, mode: 'harvest_rush' })
await new Promise(resolve => setTimeout(resolve, 0))
assert.deepEqual(zoneEvents, [{ mode: 'harvest_rush', previous: 'night_armed', changed: true }], 'the mode change is announced')

seed.close()
console.log(JSON.stringify({ oracle: 'security-transactions', chain: true, legalHold: true, halt: true, expiry: true }))
