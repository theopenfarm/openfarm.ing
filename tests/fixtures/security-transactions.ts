import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { listen } from '@stacksjs/events'
import { expireStaleMoves, startMove } from '../../app/Support/herding/moves'
import { createDeliveryPass, emergencyHaltHolding, ENDED_PRESENCE_RETENTION_MS, ingestSecurityTriggers, purgeEndedPresences, purgeExpiredIncidents, revokeDeliveryPass, securityOverviewFor, setIncidentLegalHold, setSecurityMode } from '../../app/Support/security/incidents'
import { auditAllSecurityChains } from '../../app/Commands/SecurityVerifyChain'
import { storedFenceReading } from '../../app/Support/security/fence-reading'
import { incidentRepeats } from '../../app/Support/security/incident-ingest'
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
assert.deepEqual(halt.holdings, [{ farmId: 1, abortedMoves: 1, cancelledFlights: 2 }], 'each holding is told what stopped on it')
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

// 7. A pass lets its holder in only while it is in force, and a pass that ended is
// deleted once the longest incident window that could need it has passed.
const passDay = new Date('2026-07-01T04:00:00Z')
const tanker = await createDeliveryPass(1, { label: 'Milk tanker', identifier: 'MILK-01', validHours: 4 }, passDay)
const fob = await createDeliveryPass(1, { label: 'Herd fob', kind: 'staff_fob', identifier: 'FOB-7' }, passDay)
const nextWeek = await createDeliveryPass(1, { label: 'Next week', identifier: 'NEXT-1', validHours: 4 }, new Date(passDay.getTime() + 7 * 86_400_000))
assert(tanker.ok && fob.ok && nextWeek.ok)
const arrival = (identifier: string, at: Date) => ingestSecurityTriggers(1, { signals: [{ sensorName: 'Yard gate', kind: 'gate_contact', zoneLabel: 'Yard', subject: 'vehicle', confidence: 0.9, matchedIdentifier: identifier }] }, at)
const status = async (result: Awaited<ReturnType<typeof arrival>>) => { assert(result.ok); return String(result.incident.status) }
assert.equal(await status(await arrival('milk-01', new Date(passDay.getTime() + 3_600_000))), 'suppressed', 'the tanker is let in while its pass runs')
assert.equal(await status(await arrival('MILK-01', new Date(passDay.getTime() + 5 * 3_600_000))), 'open', 'and not once it expired')
assert.equal(await status(await arrival('NEXT-1', new Date(passDay.getTime() + 3_600_000))), 'open', 'nor before a pass starts')
assert.deepEqual((await securityOverviewFor(1, new Date(passDay.getTime() + 5 * 3_600_000))).presences.map(p => p.label).sort(), ['Herd fob', 'Next week'], 'the console lists only passes in force now or later')
assert((await revokeDeliveryPass([1], Number(fob.presence.id), new Date(passDay.getTime() + 6 * 3_600_000))).ok)
assert.equal(await status(await arrival('FOB-7', new Date(passDay.getTime() + 7 * 3_600_000))), 'open', 'a revoked pass lets nobody in')
assert((await revokeDeliveryPass([1], Number(fob.presence.id), new Date(passDay.getTime() + 9 * 3_600_000))).ok)
assert.equal(rows('SELECT revoked_at FROM authorized_presences WHERE id = ?', Number(fob.presence.id))[0]!.revoked_at, new Date(passDay.getTime() + 6 * 3_600_000).toISOString(), 'revoked again, a pass keeps the date it ended')
assert.equal(await purgeEndedPresences(new Date(passDay.getTime() + 4 * 3_600_000 + ENDED_PRESENCE_RETENTION_MS - 60_000)), 0, 'an ended pass is kept for the longest incident window')
assert.equal(await purgeEndedPresences(new Date(passDay.getTime() + 6 * 3_600_000 + ENDED_PRESENCE_RETENTION_MS + 60_000)), 2, 'then the expired and the revoked pass are deleted')
assert.deepEqual(rows('SELECT label FROM authorized_presences WHERE farm_id = 1').map(r => r.label), ['Next week'], 'and the pass not yet ended stays')

// 8. The console's totals count every incident, not only the newest page of them: 130 newer
// resolved incidents push the open and held ones off the list but not out of the counts.
const backlogStart = new Date('2026-08-01T02:00:00Z')
const lastBefore = Number(rows('SELECT MAX(id) AS id FROM security_incidents')[0]!.id)
for (let i = 0; i < 130; i++)
  assert((await ingestSecurityTriggers(1, signal(`Backlog ${i}`), new Date(backlogStart.getTime() + i * 60_000))).ok)
seed.exec(`UPDATE security_incidents SET status = 'resolved' WHERE id > ${lastBefore}`)
const counted = (where: string) => Number(rows(`SELECT COUNT(*) AS n FROM security_incidents WHERE farm_id = 1 AND ${where}`)[0]!.n)
const overview = await securityOverviewFor(1, new Date(backlogStart.getTime() + 200 * 60_000))
assert.equal(overview.incidents.length, 120, 'the list shows a page of the newest')
assert(overview.incidents.every(incident => incident.status === 'resolved'), 'and the page holds only the backlog')
const expected = { open: counted(`status IN ('open', 'verifying', 'escalated')`), held: counted('legal_hold = 1'), purged: counted('purged_at IS NOT NULL') }
assert(expected.open > 0 && expected.held > 0 && expected.purged > 0, 'the older incidents include open, held and purged ones')
assert.deepEqual(
  { open: overview.metrics.openIncidents, held: overview.metrics.legalHolds, purged: overview.metrics.purgedCount },
  expected,
  'the totals count every incident on the holding',
)

// 9. The same alarm again is counted on the incident that is open, and announced once. Another
// zone, a more serious reading, a closed incident or an hour gone by raises a new one.
const repeatStart = new Date('2026-09-01T02:00:00Z')
const after = (minutes: number) => new Date(repeatStart.getTime() + minutes * 60_000)
const created: number[] = []
listen('securityincident:created' as never, ((incident: any) => { created.push(Number(incident.id)) }) as never)
const raise = async (zone: string, minutes: number) => {
  const result = await ingestSecurityTriggers(1, signal(zone), after(minutes))
  assert(result.ok)
  return { id: Number(result.incident.id), repeated: result.repeated }
}
const original = await raise('Orchard', 0)
assert.equal(original.repeated, false)
for (const minutes of [1, 2, 14, 28])
  assert.deepEqual(await raise('Orchard', minutes), { id: original.id, repeated: true }, `minute ${minutes} is the same alarm`)
const repeatLog = JSON.parse(String(rows('SELECT response_log FROM security_incidents WHERE id = ?', original.id)[0]!.response_log)) as Array<Record<string, unknown>>
assert.deepEqual(incidentRepeats(repeatLog), { count: 4, lastAt: after(28).toISOString() })
assert.equal(repeatLog.filter(entry => entry.actor === 'system:repeat').length, 1, 'in one entry')
const elsewhere = await raise('Cellar', 28)
assert.equal(elsewhere.repeated, false, 'another zone is another incident')
assert.equal((await raise('Orchard', 44)).repeated, false, 'quiet for over a quarter of an hour, it starts afresh')
for (const minutes of [40, 52])
  assert.equal((await raise('Cellar', minutes)).id, elsewhere.id)
for (const minutes of [64, 76, 87])
  assert.equal((await raise('Cellar', minutes)).id, elsewhere.id)
assert.equal((await raise('Cellar', 89)).repeated, false, 'an alarm that never stops is raised again after an hour')
seed.exec(`UPDATE security_incidents SET status = 'dismissed' WHERE zone_label = 'Cellar'`)
assert.equal((await raise('Cellar', 90)).repeated, false, 'a dismissed one is not reopened')
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(created.length, 5, 'only new incidents are announced')

// 10. A predator incident keeps the fence voltage of its hour, inside its chain hash.
seed.exec(`INSERT INTO security_sensors(farm_id, name, kind, zone_label, status, last_reading, last_heartbeat_at) VALUES
  (1, 'Old energiser', 'fence_energiser', 'Hill', 'offline', '9 kV', '${after(-300).toISOString()}'), (1, 'Hill energiser', 'fence_energiser', 'Hill', 'online', '6.2 kV', '${after(95).toISOString()}')`)
const wolf = await ingestSecurityTriggers(1, { signals: [{ sensorName: 'Hill camera', kind: 'thermal_camera', zoneLabel: 'Hill', subject: 'wolf', confidence: 0.95 }] }, after(100))
assert(wolf.ok)
seed.exec(`UPDATE security_sensors SET last_reading = '0.4 kV' WHERE name = 'Hill energiser'`)
assert.deepEqual(storedFenceReading(wolf.incident.response_log), { kv: 6.2, at: after(95).toISOString(), sensorName: 'Hill energiser' })
assert.equal((await auditAllSecurityChains()).brokenLinks, 0, 'and every chain still holds')

seed.close()
console.log(JSON.stringify({ oracle: 'security-transactions', chain: true, legalHold: true, halt: true, expiry: true, totals: true }))
