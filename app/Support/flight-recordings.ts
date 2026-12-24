import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { detectEvidenceMagic, stripJpegExif } from './security/evidence-sanitizer'
import { inTransaction } from './transaction'
import { isUtcInstant } from './validation-guards'
import { storedFile } from './stored-files'

/**
 * What a drone recorded of a flight: where it was, and what its camera saw.
 *
 * The drone sends both after it has landed and found a connection, in as many
 * requests as it takes, so everything here can be sent again: a repeated track
 * or picture changes nothing, and one cut off halfway is simply continued.
 */

/** An hour and a half at one point a second. */
const MAX_POINTS = 5_400
const MAX_FRAMES_PER_FLIGHT = 240
/** A picture to look at in a replay, not to measure with: 1280 pixels wide fits. */
const MAX_FRAME_BYTES = 300 * 1024
/** The newest flights keep their pictures; they are in the database and so in every backup of it. */
const MAX_FRAME_BYTES_PER_HOLDING = 200 * 1024 * 1024
export const FRAME_RETENTION_DAYS = 60
const CLOCK_DRIFT_MS = 5 * 60_000

/** `[seconds, latitude, longitude, altitude m, heading deg, battery %]` */
export type TrackPoint = [number, number, number, number, number | null, number | null]
/** `[seconds, latitude, longitude]` */
export type MobPoint = [number, number, number]

export interface FlightTrackInput {
  startedAt: string
  points: TrackPoint[]
  mobPoints: MobPoint[] | null
}

export interface FlightFrameInput {
  sequence: number
  offsetSeconds: number
  latitude: number
  longitude: number
  altitudeM: number | null
  headingDeg: number | null
  jpeg: Uint8Array
}

function reading(value: unknown, at: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw new RangeError(`${at} must be a number from ${min} to ${max}.`)
  return value
}

const maybe = (value: unknown, at: string, min: number, max: number): number | null => value === undefined || value === null ? null : reading(value, at, min, max)

function body(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new RangeError('The request body must be an object.')
  return input as Record<string, unknown>
}

function rows(value: unknown, at: string, min: number): unknown[][] {
  if (!Array.isArray(value) || value.length < min || value.length > MAX_POINTS || !value.every(Array.isArray))
    throw new RangeError(`${at} must be ${min} to ${MAX_POINTS} lists.`)
  let last = -1
  for (const [i, row] of (value as unknown[][]).entries()) {
    const seconds = reading(row[0], `${at}[${i}][0]`, 0, 86_400)
    if (seconds <= last)
      throw new RangeError(`${at}[${i}][0] must be later than the point before it.`)
    last = seconds
  }
  return value as unknown[][]
}

/** Read a track, or say which value is wrong. */
export function parseFlightTrack(input: unknown, now = new Date()): FlightTrackInput {
  const sent = body(input)
  const startedAt = String(sent.started_at ?? '')
  if (!isUtcInstant(startedAt) || Date.parse(startedAt) > now.getTime() + CLOCK_DRIFT_MS)
    throw new RangeError('started_at must be a past date and time in UTC, for example 2027-04-18T06:40:00.000Z.')
  const points = rows(sent.points, 'points', 2).map((row, i): TrackPoint => [
    row[0] as number,
    reading(row[1], `points[${i}][1] (latitude)`, -90, 90),
    reading(row[2], `points[${i}][2] (longitude)`, -180, 180),
    reading(row[3], `points[${i}][3] (altitude)`, -500, 10_000),
    maybe(row[4], `points[${i}][4] (heading)`, 0, 360),
    maybe(row[5], `points[${i}][5] (battery)`, 0, 100),
  ])
  const mobPoints = sent.mob_points === undefined || sent.mob_points === null
    ? null
    : rows(sent.mob_points, 'mob_points', 1).map((row, i): MobPoint => [
        row[0] as number,
        reading(row[1], `mob_points[${i}][1] (latitude)`, -90, 90),
        reading(row[2], `mob_points[${i}][2] (longitude)`, -180, 180),
      ])
  return { startedAt: new Date(startedAt).toISOString(), points, mobPoints }
}

/** Read one picture, cleaned of the camera's own notes, or say what is wrong with it. */
export function parseFlightFrame(input: unknown): FlightFrameInput {
  const sent = body(input)
  const sequence = reading(sent.sequence, 'sequence', 1, MAX_FRAMES_PER_FLIGHT)
  if (!Number.isInteger(sequence))
    throw new RangeError('sequence must be a whole number.')
  const encoded = sent.jpeg_base64
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(MAX_FRAME_BYTES * 4 / 3) + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    throw new RangeError(`jpeg_base64 must be a JPEG of at most ${MAX_FRAME_BYTES / 1024} KB, base64 encoded.`)
  const bytes = new Uint8Array(Buffer.from(encoded, 'base64'))
  if (bytes.length > MAX_FRAME_BYTES || detectEvidenceMagic(bytes) !== 'jpeg')
    throw new RangeError(`jpeg_base64 must be a JPEG of at most ${MAX_FRAME_BYTES / 1024} KB, base64 encoded.`)
  return {
    sequence,
    offsetSeconds: reading(sent.offset_seconds, 'offset_seconds', 0, 86_400),
    latitude: reading(sent.latitude, 'latitude', -90, 90),
    longitude: reading(sent.longitude, 'longitude', -180, 180),
    altitudeM: maybe(sent.altitude_m, 'altitude_m', -500, 10_000),
    headingDeg: maybe(sent.heading_deg, 'heading_deg', 0, 360),
    jpeg: stripJpegExif(bytes).bytes,
  }
}

/**
 * The flight this drone may add a recording to: one it was handed, once it has
 * left. A herd drive names no drone beforehand, so the first drone of the
 * holding to send its recording is entered as the one that flew it.
 */
export async function flightToRecord(farmId: number, droneId: number, missionId: number): Promise<{ id: number } | null> {
  const mission = await db.selectFrom('missions').select(['id', 'drone_id', 'purpose', 'status'])
    .where('id', '=', missionId).where('farm_id', '=', farmId).executeTakeFirst()
  if (!mission || !['flying', 'processing', 'complete', 'failed'].includes(String(mission.status)))
    return null
  if (Number(mission.drone_id) === droneId)
    return { id: missionId }
  if (mission.drone_id !== null || mission.purpose !== 'automated-herding')
    return null
  const taken = await db.updateTable('missions').set({ drone_id: droneId, updated_at: new Date().toISOString() })
    .where('id', '=', missionId).where('farm_id', '=', farmId).where('drone_id', 'is', null).returning(['id']).executeTakeFirst()
  return taken ? { id: missionId } : null
}

/** Store a flight's track. A longer one replaces what was sent before; a shorter one leaves it. */
export async function saveFlightTrack(farmId: number, missionId: number, track: FlightTrackInput, source: 'drone' | 'sample' = 'drone'): Promise<{ stored: boolean, points: number }> {
  return inTransaction(async (trx) => {
    const now = new Date().toISOString()
    const held = await trx.selectFrom('flight_tracks').select(['id', 'source', 'duration_seconds', 'points']).where('mission_id', '=', missionId).executeTakeFirst()
    const duration = track.points[track.points.length - 1]![0]
    // A real recording always replaces a sample, never the other way round.
    if (held && !(held.source === 'sample' && source === 'drone') && (source !== held.source || Number(held.duration_seconds) >= duration))
      return { stored: false, points: (JSON.parse(String(held.points)) as unknown[]).length }
    const columns = {
      source,
      started_at: track.startedAt,
      duration_seconds: duration,
      points: JSON.stringify(track.points),
      mob_points: track.mobPoints ? JSON.stringify(track.mobPoints) : null,
      updated_at: now,
    }
    if (held)
      await trx.updateTable('flight_tracks').set(columns).where('id', '=', Number(held.id)).execute()
    else
      await trx.insertInto('flight_tracks').values({ farm_id: farmId, mission_id: missionId, ...columns, created_at: now }).execute()
    return { stored: true, points: track.points.length }
  }, sqliteWriteOptions())
}

/** Store one picture of a flight. `conflict` when that number already is another picture. */
export async function saveFlightFrame(farmId: number, missionId: number, frame: FlightFrameInput, now = new Date()): Promise<'stored' | 'repeated' | 'conflict'> {
  const sha256 = createHash('sha256').update(frame.jpeg).digest('hex')
  return inTransaction(async (trx) => {
    const held = await trx.selectFrom('flight_frames').select(['sha256']).where('mission_id', '=', missionId).where('sequence', '=', frame.sequence).executeTakeFirst()
    if (held)
      return held.sha256 === sha256 ? 'repeated' : 'conflict'
    await trx.insertInto('flight_frames').values({
      farm_id: farmId,
      mission_id: missionId,
      sequence: frame.sequence,
      offset_seconds: frame.offsetSeconds,
      latitude: frame.latitude,
      longitude: frame.longitude,
      altitude_m: frame.altitudeM,
      heading_deg: frame.headingDeg,
      sha256,
      byte_length: frame.jpeg.length,
      ...storedFile(frame.jpeg),
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    }).execute()

    // Make room by dropping the pictures of the oldest flights, whole flights at a time.
    const flights = await trx.unsafe<{ mission_id: unknown, bytes: unknown }>(
      'SELECT mission_id, SUM(byte_length) AS bytes FROM flight_frames WHERE farm_id = ? GROUP BY mission_id ORDER BY MAX(id) DESC', [farmId])
    let kept = 0
    for (const flight of flights) {
      kept += Number(flight.bytes)
      if (kept > MAX_FRAME_BYTES_PER_HOLDING && Number(flight.mission_id) !== missionId)
        await trx.deleteFrom('flight_frames').where('farm_id', '=', farmId).where('mission_id', '=', Number(flight.mission_id)).execute()
    }
    return 'stored'
  }, sqliteWriteOptions())
}

/** What all holdings' camera pictures may take together, so a busy season cannot fill the disk the database is on. */
const MAX_FRAME_BYTES_TOTAL = 6 * 1024 * 1024 * 1024

/**
 * Delete camera pictures past their time, and those of the oldest flights
 * anywhere once all of them together are too much. The track stays with the
 * flight it belongs to.
 */
export async function purgeFlightFrames(nowMs = Date.now(), maxTotalBytes = MAX_FRAME_BYTES_TOTAL): Promise<number> {
  const before = new Date(nowMs - FRAME_RETENTION_DAYS * 86_400_000).toISOString()
  const gone = await db.deleteFrom('flight_frames').where('created_at', '<', before).returning(['id']).execute()
  let removed = gone.length
  const flights = await db.unsafe<{ mission_id: unknown, bytes: unknown }>('SELECT mission_id, SUM(byte_length) AS bytes FROM flight_frames GROUP BY mission_id ORDER BY MAX(id) DESC')
  let kept = 0
  for (const flight of flights) {
    kept += Number(flight.bytes)
    if (kept > maxTotalBytes)
      removed += (await db.deleteFrom('flight_frames').where('mission_id', '=', Number(flight.mission_id)).returning(['id']).execute()).length
  }
  return removed
}
