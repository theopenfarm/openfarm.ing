import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { CaptureEmailDriver, mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import NotifyTeamOfVisitBooking from '../../app/Actions/NotifyTeamOfVisitBooking'
import AuditIntegrityAndEnergy from '../../app/Jobs/AuditIntegrityAndEnergy'
import SendVisitBookingNotice from '../../app/Jobs/SendVisitBookingNotice'
import { parseFlightFrame, purgeFlightFrames, saveFlightFrame } from '../../app/Support/flight-recordings'
import { purgeExpiredIncidents } from '../../app/Support/security/incident-retention'
import { checkSensorHeartbeats } from '../../app/Support/security/sensor-watch'
import { ensureSqliteSafetyPragmas } from '../../app/Support/sqlite-pragmas'
import { compactStoredFiles, storedBytes } from '../../app/Support/stored-files'
import { holding, read, visitor } from '../support/console-visitor'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()
await ensureSqliteSafetyPragmas()

const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top', hectares: 5 }])
const flights: number[] = []
for (let i = 0; i < 3; i++) {
  const row = await db.insertInto('missions').values({ farm_id: farm.id, field_id: farm.fields[0], purpose: 'field-mapping', status: 'complete' } as any).returning(['id']).executeTakeFirst()
  flights.push(Number(row!.id))
}

/** The smallest thing that passes for a JPEG, told apart by `mark`. */
const jpeg = (mark: number) => new Uint8Array([0xFF, 0xD8, 0xFF, 0xDB, 0x00, 0x04, mark, 0x01, 0xFF, 0xDA, 0x00, 0x02, mark, 0xFF, 0xD9])
const frame = (sequence: number, mark: number) => parseFlightFrame({ sequence, offset_seconds: sequence, latitude: 50, longitude: 10, jpeg_base64: Buffer.from(jpeg(mark)).toString('base64') })

// 1. A picture is stored as bytes and served as it was. An older one kept as text is served too, and moved over.
assert.equal(await saveFlightFrame(farm.id, flights[0]!, frame(1, 7)), 'stored')
const kind = async (id: number) => (await db.unsafe<{ kind: string, text: string }>('SELECT typeof(content) AS kind, content_base64 AS text FROM flight_frames WHERE mission_id = ? AND sequence = ?', [flights[0]!, id]))[0]!
assert.deepEqual({ ...await kind(1) }, { kind: 'blob', text: '' })
const old = jpeg(9)
await db.insertInto('flight_frames').values({ farm_id: farm.id, mission_id: flights[0]!, sequence: 2, offset_seconds: 2, latitude: 50, longitude: 10, sha256: createHash('sha256').update(old).digest('hex'), byte_length: old.length, content_base64: Buffer.from(old).toString('base64') } as any).execute()
await db.insertInto('flight_frames').values({ farm_id: farm.id, mission_id: flights[0]!, sequence: 3, offset_seconds: 3, latitude: 50, longitude: 10, sha256: 'x', byte_length: 99, content_base64: 'AAAA' } as any).execute()
const served = async (sequence: number) => new Uint8Array(await (await read(`/api/flights/${flights[0]}/frames/${sequence}`, owner.token)).arrayBuffer())
assert.deepEqual(await served(1), frame(1, 7).jpeg)
assert.deepEqual(await served(2), old)
assert.equal(await compactStoredFiles(), 1, 'the damaged one is left alone')
assert.equal((await kind(2)).kind, 'blob')
assert.equal((await kind(3)).text, 'AAAA')
assert.deepEqual(await served(2), old, 'and nobody sees a difference')
assert.equal(await compactStoredFiles(), 0)
assert.equal(storedBytes({ content: null, content_base64: 'not base64!' }), null)

// 2. All pictures together have a limit: the oldest flights lose theirs first.
await db.deleteFrom('flight_frames').where('sequence', '=', 3).execute()
await saveFlightFrame(farm.id, flights[1]!, frame(1, 1))
await saveFlightFrame(farm.id, flights[2]!, frame(1, 2))
const size = frame(1, 1).jpeg.length
assert.equal(await purgeFlightFrames(Date.now()), 0)
assert.equal(await purgeFlightFrames(Date.now(), size * 2), 2)
assert.deepEqual((await db.selectFrom('flight_frames').select(['mission_id']).orderBy('id', 'asc').execute()).map(row => Number(row.mission_id)), flights.slice(1))

// 3. Sensors went quiet and the jamming check fails: the holding still hears that they are offline.
const quiet = new Date(Date.now() - 20 * 60_000).toISOString()
for (const name of ['Gate', 'Yard'])
  await db.insertInto('security_sensors').values({ farm_id: farm.id, name, kind: 'gate_contact', zone_label: name, status: 'online', last_heartbeat_at: quiet } as any).execute()
await db.insertInto('perimeter_zones').values({ farm_id: farm.id, name: 'Yard', security_mode: 'night_armed' } as any).execute()
await db.unsafe('CREATE TRIGGER no_incident BEFORE INSERT ON security_incidents BEGIN SELECT RAISE(ABORT, \'no incident today\'); END')
const watched = await checkSensorHeartbeats()
assert.deepEqual([watched.flaggedOffline, watched.jammingAlerts, watched.failedFarms], [2, 0, 1])
assert.equal((await db.selectFrom('security_sensors').select(['id']).where('status', '=', 'offline').execute()).length, 2)
await db.unsafe('DROP TRIGGER no_incident')
assert.equal((await checkSensorHeartbeats()).jammingAlerts, 1, 'the next run finds the jamming')

// 4. A visit booking waits on the queue, so a mail server that is down does not lose it.
const booking = await (NotifyTeamOfVisitBooking as unknown as { handle: (payload: unknown) => Promise<{ ok: boolean }> }).handle({ name: 'Jan', email: 'jan@example.test', farm_name: 'Jansen' })
assert.equal(booking.ok, true)
const notice = (await db.selectFrom('jobs').select(['queue', 'payload']).execute() as { queue: string, payload: string }[]).find(row => row.payload.includes('SendVisitBookingNotice'))
assert(notice && notice.queue === 'emails' && notice.payload.includes('jan@example.test'))
const attempts: unknown[] = []
const handle = (SendVisitBookingNotice as unknown as { handle: (payload: unknown) => Promise<void> }).handle
await handle({ to: 'team@example.test', replyTo: 'jan@example.test', subject: 'Visit', text: 'Visit', html: '<p>Visit</p>' })
CaptureEmailDriver.prototype.send = async (message: unknown) => {
  attempts.push(message)
  return { success: false, provider: 'capture', message: 'refused' } as never
}
await assert.rejects(handle({ to: 'team@example.test', replyTo: 'jan@example.test', subject: 'Visit', text: 'Visit', html: '<p>Visit</p>' }), 'a refusal fails the job, which is tried again')
assert.equal(attempts.length, 1)
assert(Number((SendVisitBookingNotice as unknown as { tries: number }).tries) > 1)

// 5. The purge says so when it cannot read what is due.
await db.unsafe('ALTER TABLE security_incidents RENAME TO security_incidents_away')
await assert.rejects(purgeExpiredIncidents())
await db.unsafe('ALTER TABLE security_incidents_away RENAME TO security_incidents')
assert.equal((await purgeExpiredIncidents()).purged, 0)

// 6. The nightly job trims the write-ahead log.
await db.unsafe('CREATE TABLE filler (body TEXT)')
await db.unsafe('INSERT INTO filler SELECT hex(randomblob(2000)) FROM missions, missions b, missions c')
const walBefore = statSync(`${privateDatabase}-wal`).size
const night = await (AuditIntegrityAndEnergy as unknown as { handle: () => Promise<{ walBytes: number }> }).handle()
assert.equal(night.walBytes, 0)
// Only the job's own last writes are left in it.
assert(statSync(`${privateDatabase}-wal`).size < walBefore / 2)
assert.equal(Number(Object.values((await db.unsafe<Record<string, unknown>>('PRAGMA secure_delete'))[0]!)[0]), 1, 'what is deleted is overwritten')

console.log(JSON.stringify({ oracle: 'nightly-upkeep' }))
