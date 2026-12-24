import type { ReplayBasis, ReplayData, ReplayPoint } from '../../resources/functions/flight-replay'
import type { MobPoint, TrackPoint } from './flight-recordings'
import type { LonLat } from './geospatial/parcel-import'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { photoUnder } from './aerial/photos'
import { AERIAL_SOURCES } from './aerial/sources'
import { fieldScope } from './dashboard'
import { surveySpec } from './drone/payload-surveys'
import { farthestCornerM, planSurveyRoute } from './drone/survey-route'
import { sampleGround } from './sample-flights'
import { surveyOf } from './geospatial/field-gates'
import { fromFieldSpace } from './geospatial/parcel-import'
import { moveGeoPath } from './herding/moves/route'

/**
 * A flight or a herd drive, ready to be played back on a map.
 *
 * What is shown is always one of three things, and `basis` says which:
 *
 *  - `recorded`: the track and pictures the drone sent.
 *  - `planned`: no recording exists, so the route it was given is played at
 *    the flight's own length. It never has pictures.
 *  - `sample`: a made-up flight on a demonstration holding.
 *
 * The page puts that in words above the map. Nothing is ever filled in from
 * one kind to look like another.
 */

export interface ReplayMark { id: number, t: number, label: string, kind: string, severity: string, x: number, y: number }

export interface Replay {
  kind: 'flight' | 'drive'
  basis: ReplayBasis
  id: number
  farmId: number
  title: string
  purpose: string
  status: string
  flownAt: string
  data: ReplayData
  outlines: Array<{ name: string, points: string }>
  exclusions: string[]
  corridor: string
  route: string
  marks: ReplayMark[]
  /** The aerial photo under the map, placed in its pixels. */
  ground: { url: string, x: number, y: number, width: number, height: number, credit: string, licence: string, licenceUrl: string } | null
}

const WIDTH = 1000
const MARGIN = 60
const DEFAULT_SURVEY = 'multispectral'
/** Findings beyond this many would hide the map they are on. */
const MAX_MARKS = 200

type Row = Record<string, any>

function stored<T>(raw: unknown, what: string): T[] {
  if (typeof raw !== 'string' || !raw)
    return []
  try {
    const value = JSON.parse(raw)
    return Array.isArray(value) ? value : []
  }
  catch {
    log.warn(`[replay] ${what} could not be read`)
    return []
  }
}

interface View { width: number, height: number, place: (at: LonLat) => [number, number] }

/** Fit places on the ground into the drawn map, north up and undistorted. */
function viewOf(places: readonly LonLat[]): View {
  const lons = places.map(place => place[0])
  const lats = places.map(place => place[1])
  const low = (values: number[]) => values.reduce((a, b) => Math.min(a, b))
  const high = (values: number[]) => values.reduce((a, b) => Math.max(a, b))
  const [west, east, south, north] = [low(lons), high(lons), low(lats), high(lats)]
  const squeeze = Math.cos((south + north) / 2 * Math.PI / 180)
  const across = Math.max((east - west) * squeeze, 1e-6)
  const down = Math.max(north - south, 1e-6)
  // No taller than wide, so the whole map fits on a phone.
  const scale = (WIDTH - 2 * MARGIN) / Math.max(across, down)
  const left = (WIDTH - across * scale) / 2
  return {
    width: WIDTH,
    height: Math.max(420, Math.round(down * scale + 2 * MARGIN)),
    place: ([lon, lat]) => {
      const top = (Math.max(420, Math.round(down * scale + 2 * MARGIN)) - down * scale) / 2
      return [Number((left + (lon - west) * squeeze * scale).toFixed(1)), Number((top + (north - lat) * scale).toFixed(1))]
    },
  }
}

const line = (points: ReadonlyArray<readonly [number, number]>) => points.map(([x, y]) => `${x},${y}`).join(' ')

/** The second at which the track comes closest to a place on the map. */
function nearestMoment(points: readonly ReplayPoint[], x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY
  let t = 0
  for (const point of points) {
    const apart = (point[1] - x) ** 2 + (point[2] - y) ** 2
    if (apart < best) {
      best = apart
      t = point[0]
    }
  }
  return t
}

/** Spread seconds over a line by the distance along it, so something moves along it at a steady pace. */
function paced(places: readonly LonLat[], seconds: number): Array<[number, LonLat]> {
  const squeeze = Math.cos((places[0]?.[1] ?? 0) * Math.PI / 180)
  const run: number[] = [0]
  for (let i = 1; i < places.length; i++)
    run.push(run[i - 1]! + Math.hypot((places[i]![0] - places[i - 1]![0]) * squeeze, places[i]![1] - places[i - 1]![1]))
  const total = run[run.length - 1] || 1
  return places.map((place, i) => [Number((run[i]! / total * seconds).toFixed(1)), place])
}

/** The route a survey drone would be given over this field, from where it stands or the field's corner. */
function plannedTrack(ring: LonLat[], holes: LonLat[][], drone: Row | undefined, minutes: number): TrackPoint[] | null {
  const spec = surveySpec(String(drone?.payload ?? DEFAULT_SURVEY))
  const dock: LonLat | null = drone?.latitude != null && drone?.longitude != null ? [Number(drone.longitude), Number(drone.latitude)] : null
  const start = dock && farthestCornerM(ring, dock) <= 5_000 ? dock : ring[0]!
  const route = planSurveyRoute({ ring, holes }, start, spec.lineSpacingM > 0 ? spec : surveySpec(DEFAULT_SURVEY))
  if (!route)
    return null
  const places: LonLat[] = [start, ...route.lines.flat(), start]
  return paced(places, (minutes > 0 ? minutes : route.estimatedMinutes) * 60).map(([t, [lon, lat]]) => [t, lat, lon, route.altitudeM, null, null])
}

/** `/api/flights/12/frames/3?farm=4` */
export const frameUrl = (farmId: number, missionId: number, sequence: number) => `/api/flights/${missionId}/frames/${sequence}?farm=${farmId}`

async function recording(farmId: number, missionId: number) {
  const track = await db.selectFrom('flight_tracks').selectAll().where('mission_id', '=', missionId).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
  const frames = await db.selectFrom('flight_frames').select(['sequence', 'offset_seconds', 'latitude', 'longitude'])
    .where('mission_id', '=', missionId).where('farm_id', '=', farmId).orderBy('offset_seconds', 'asc').orderBy('sequence', 'asc').execute() as Row[]
  const points = track ? stored<TrackPoint>(track.points, `the track of flight ${missionId}`) : []
  return points.length >= 2
    ? { points, mob: stored<MobPoint>(track!.mob_points, `the mob on flight ${missionId}`), frames, source: track!.source === 'sample' ? 'sample' as const : 'recorded' as const, startedAt: String(track!.started_at) }
    : null
}

interface Ground {
  points: TrackPoint[]
  mob: MobPoint[]
  frames: Row[]
  outlines: Array<{ name: string, ring: LonLat[] }>
  exclusions: LonLat[][]
  corridor: LonLat[]
  findings: Array<Omit<ReplayMark, 't' | 'x' | 'y'> & { at: LonLat }>
}

async function photoBehind(farmId: number, view: View, places: readonly LonLat[]): Promise<Replay['ground']> {
  const photo = await photoUnder(farmId, places)
  const source = photo ? AERIAL_SOURCES[photo.source] : undefined
  if (!photo || !source)
    return null
  const [left, top] = view.place([photo.box[0], photo.box[3]])
  const [right, bottom] = view.place([photo.box[2], photo.box[1]])
  return { url: photo.url, x: left, y: top, width: Number((right - left).toFixed(1)), height: Number((bottom - top).toFixed(1)), credit: source.credit, licence: source.licence, licenceUrl: source.licenceUrl }
}

/** Draw everything known about the ground onto one map. */
async function draw(ground: Ground, about: Omit<Replay, 'data' | 'outlines' | 'exclusions' | 'corridor' | 'route' | 'marks' | 'ground'>, sampleImage: ReplayData['sampleImage']): Promise<Replay> {
  const track = ground.points.map((point): LonLat => [point[2], point[1]])
  const view = viewOf([...track, ...ground.outlines.flatMap(outline => outline.ring), ...ground.corridor, ...ground.mob.map((point): LonLat => [point[2], point[1]])])
  const under = await photoBehind(about.farmId, view, [...track, ...ground.outlines.flatMap(outline => outline.ring)])
  const points = ground.points.map((point): ReplayPoint => [point[0], ...view.place([point[2], point[1]]), point[3], point[4] ?? null, point[5] ?? null])
  const mob = ground.mob.map((point): [number, number, number] => [point[0], ...view.place([point[2], point[1]])])
  const marks = ground.findings.slice(0, MAX_MARKS).map(({ at, ...finding }): ReplayMark => {
    const [x, y] = view.place(at)
    return { ...finding, x, y, t: nearestMoment(points, x, y) }
  }).sort((a, b) => a.t - b.t || a.id - b.id)
  return {
    ...about,
    outlines: ground.outlines.map(outline => ({ name: outline.name, points: line(outline.ring.map(view.place)) })),
    exclusions: ground.exclusions.map(ring => line(ring.map(view.place))),
    corridor: line(ground.corridor.map(view.place)),
    route: line(points.map((point): [number, number] => [point[1], point[2]])),
    marks,
    ground: under,
    data: {
      basis: about.basis,
      durationSeconds: Math.max(points[points.length - 1]?.[0] ?? 0, mob[mob.length - 1]?.[0] ?? 0),
      width: view.width,
      height: view.height,
      points,
      mob,
      frames: ground.frames.map((frame) => {
        const [x, y] = view.place([Number(frame.longitude), Number(frame.latitude)])
        return { t: Number(frame.offset_seconds), x, y, url: frameUrl(about.farmId, Number(frame.mission_id ?? about.id), Number(frame.sequence)) }
      }),
      findings: marks.map(mark => ({ id: mark.id, t: mark.t, x: mark.x, y: mark.y })),
      sampleImage: about.basis === 'sample' && ground.frames.length === 0 ? sampleImage : null,
    },
  }
}

async function flightFindings(farmId: number, missionId: number, survey: ReturnType<typeof surveyOf>, readable: number[] | null): Promise<Ground['findings']> {
  if (readable?.length === 0)
    return []
  let query = db.selectFrom('detections').select(['id', 'kind', 'label', 'severity', 'x', 'y', 'latitude', 'longitude'])
    .where('farm_id', '=', farmId).where('mission_id', '=', missionId)
  if (readable)
    query = query.where('field_id', 'in', readable)
  const rows = await query.orderBy('id', 'asc').limit(MAX_MARKS).execute() as Row[]
  return rows.flatMap((row) => {
    const at: LonLat | null = row.latitude != null && row.longitude != null
      ? [Number(row.longitude), Number(row.latitude)]
      : survey && row.x != null && row.y != null ? fromFieldSpace([Number(row.x), Number(row.y)], survey.bbox) : null
    return at ? [{ id: Number(row.id), label: String(row.label ?? ''), kind: String(row.kind ?? ''), severity: String(row.severity ?? ''), at }] : []
  })
}

/**
 * One flight of a holding, or null when there is no such flight or nothing
 * about it can be drawn. `flights` and `detections` are the fields the viewer
 * may see either on: null for all of them.
 */
export async function replayFlight(farmId: number, missionId: number, scope: { flights: number[] | null, detections: number[] | null }): Promise<Replay | null> {
  const flights = fieldScope(scope.flights)
  const mission = await db.selectFrom('missions').selectAll().where('id', '=', missionId).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
  if (!mission || (flights && !flights.includes(Number(mission.field_id))))
    return null
  const field = await db.selectFrom('fields').selectAll().where('id', '=', Number(mission.field_id)).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
  const recorded = await recording(farmId, missionId)
  // A demonstration field has a drawing and no survey; its sample flight was laid over the same made-up ground.
  const survey = field ? surveyOf(field) ?? (recorded?.source === 'sample' ? sampleGround(field) : null) : null
  let points = recorded?.points ?? null
  // Only a flight that took place is played: a planned one has not happened.
  const flown = ['flying', 'processing', 'complete'].includes(String(mission.status)) || (mission.status === 'failed' && mission.flown_at)
  if (!points && survey && flown && mission.purpose !== 'automated-herding') {
    const drone = mission.drone_id
      ? await db.selectFrom('drones').select(['payload', 'latitude', 'longitude']).where('id', '=', Number(mission.drone_id)).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
      : undefined
    points = plannedTrack(survey.ring, holesOf(field), drone, Number(mission.duration_minutes ?? 0))
  }
  if (!points)
    return null
  return draw({
    points,
    mob: recorded?.mob ?? [],
    frames: recorded?.frames ?? [],
    outlines: survey ? [{ name: String(field!.name ?? ''), ring: survey.ring }] : [],
    exclusions: [],
    corridor: [],
    findings: await flightFindings(farmId, missionId, survey, fieldScope(scope.detections)),
  }, {
    kind: 'flight',
    basis: recorded?.source ?? 'planned',
    id: missionId,
    farmId,
    title: String(field?.name ?? ''),
    purpose: String(mission.purpose ?? ''),
    status: String(mission.status ?? ''),
    flownAt: String(recorded?.startedAt || mission.flown_at || ''),
  }, 'field')
}

function holesOf(field: Row | undefined): LonLat[][] {
  try {
    const world = typeof field?.world_geometry === 'string' ? JSON.parse(field.world_geometry) : field?.world_geometry
    return Array.isArray(world?.holes) ? world.holes : []
  }
  catch {
    return []
  }
}

/** A drive's sketch, 0 to 1 with y downwards, laid out like places so it can be drawn by the same code. */
function sketched(raw: unknown): LonLat[] {
  try {
    const points = typeof raw === 'string' && raw ? JSON.parse(raw)?.points : null
    return Array.isArray(points) ? points.map(([x, y]): LonLat => [Number(x) / 100, -Number(y) / 100]).filter(place => place.every(Number.isFinite)) : []
  }
  catch {
    log.warn('[replay] a stored corridor could not be read')
    return []
  }
}

/** One herd drive: the drone's recording where there is one, else the animals' planned way at the drive's own length. */
export async function replayDrive(farmId: number, moveId: number): Promise<Replay | null> {
  const move = await db.selectFrom('herd_moves').selectAll().where('id', '=', moveId).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
  if (!move?.started_at)
    return null
  const herd = await db.selectFrom('herds').select(['name']).where('id', '=', Number(move.herd_id)).where('farm_id', '=', farmId).executeTakeFirst() as Row | undefined
  const recorded = move.mission_id ? await recording(farmId, Number(move.mission_id)) : null
  const blocks = await db.selectFrom('fields').selectAll().where('farm_id', '=', farmId)
    .where('id', 'in', [Number(move.from_field_id), Number(move.to_field_id)]).execute() as Row[]
  const outlines = blocks.flatMap((block) => {
    const survey = surveyOf(block)
    return survey ? [{ name: String(block.name ?? ''), ring: survey.ring }] : []
  })
  const geo = await moveGeoPath(move)
  // Blocks that were never surveyed have no place on the ground, only a sketch of the way between them.
  const planned = geo?.corridor.map(([lat, lon]): LonLat => [lon, lat]) ?? (recorded ? [] : sketched(move.corridor))
  const seconds = Number(move.drive_minutes ?? 0) > 0
    ? Number(move.drive_minutes) * 60
    : Math.max(60, (Date.parse(String(move.completed_at ?? '')) - Date.parse(String(move.started_at))) / 1000 || 600)
  const mob = recorded?.mob.length
    ? recorded.mob
    : recorded ? [] : paced(planned, seconds).map(([t, [lon, lat]]): MobPoint => [t, lat, lon])
  if (!recorded && mob.length < 2)
    return null
  return draw({
    // Without a recording nobody knows where the drone was, so only the animals are shown.
    points: recorded?.points ?? [],
    mob,
    frames: (recorded?.frames ?? []).map(frame => ({ ...frame, mission_id: move.mission_id })),
    outlines: geo || recorded ? outlines : [],
    exclusions: geo?.exclusions.map(ring => ring.map(([lat, lon]): LonLat => [lon, lat])) ?? [],
    corridor: planned,
    findings: [],
  }, {
    kind: 'drive',
    basis: recorded?.source ?? 'planned',
    id: moveId,
    farmId,
    title: String(herd?.name ?? ''),
    purpose: 'automated-herding',
    status: String(move.status ?? ''),
    flownAt: String(move.started_at),
  }, 'pasture')
}

/** Which of these flights have something to play: a recording, or a surveyed field to draw their route on. */
export async function replayableFlights(farmId: number, missionIds: readonly number[]): Promise<Set<number>> {
  const found = new Set<number>()
  for (let i = 0; i < missionIds.length; i += 400) {
    const chunk = missionIds.slice(i, i + 400)
    const marks = chunk.map(() => '?').join(', ')
    const rows = await db.unsafe<{ id: unknown }>(`SELECT m.id FROM missions m
      LEFT JOIN flight_tracks t ON t.mission_id = m.id
      LEFT JOIN fields f ON f.id = m.field_id
      WHERE m.farm_id = ? AND m.id IN (${marks})
        AND (t.id IS NOT NULL OR (m.purpose != 'automated-herding' AND f.world_geometry IS NOT NULL
          AND (m.status IN ('flying', 'processing', 'complete') OR (m.status = 'failed' AND m.flown_at IS NOT NULL))))`, [farmId, ...chunk])
    for (const row of rows)
      found.add(Number(row.id))
  }
  return found
}

/** The newest flight of each field that can be played, by field. `fieldIds` is null for all of them. */
export async function latestReplays(farmId: number, fieldIds: readonly number[] | null): Promise<Map<number, number>> {
  const latest = new Map<number, number>()
  if (fieldIds?.length === 0)
    return latest
  let query = db.selectFrom('missions').select(['id', 'field_id']).where('farm_id', '=', farmId).where('flown_at', 'is not', null)
  if (fieldIds)
    query = query.where('field_id', 'in', [...fieldIds])
  const flights = await query.orderBy('flown_at', 'desc').limit(400).execute() as Row[]
  const playable = await replayableFlights(farmId, flights.map(flight => Number(flight.id)))
  for (const flight of flights) {
    if (playable.has(Number(flight.id)) && !latest.has(Number(flight.field_id)))
      latest.set(Number(flight.field_id), Number(flight.id))
  }
  return latest
}

/** The recorded flight in the air at a moment, such as when an alarm went off, and how far into it that was. */
export async function flightDuring(farmId: number, iso: string): Promise<{ missionId: number, seconds: number } | null> {
  const at = Date.parse(iso)
  if (!Number.isFinite(at))
    return null
  const rows = await db.selectFrom('flight_tracks').select(['mission_id', 'started_at', 'duration_seconds'])
    .where('farm_id', '=', farmId).where('started_at', '<=', new Date(at).toISOString())
    .where('started_at', '>=', new Date(at - 86_400_000).toISOString()).orderBy('started_at', 'desc').limit(20).execute() as Row[]
  for (const row of rows) {
    const seconds = (at - Date.parse(String(row.started_at))) / 1000
    if (seconds <= Number(row.duration_seconds))
      return { missionId: Number(row.mission_id), seconds: Math.round(seconds) }
  }
  return null
}
