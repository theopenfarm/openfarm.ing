import type { LonLat } from '../geospatial/parcel-import'
import type { SurveyRoute, SurveySpec } from './survey-route'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { sunElevationDeg } from '../agronomy/sunset'
import { fetchFieldWeather } from '../agronomy/weather-provider'
import { hasOpenGroundingOccurrence, summarizeEasaOccurrences } from '../fleet/easa-occurrence'
import { aircraftGrounded } from '../fleet/flight-blackbox'
import { evaluateAssetAirworthiness, fleetAssetFromDrone } from '../fleet/maintenance'
import { groundExclusions } from '../geospatial/field-exclusions'
import { isoToWallDay } from '../local-time'
import { isHoldingFeatureEnabled } from '../security/feature-killswitch'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { inTransaction } from '../transaction'
import { flyableSurveys, inSolarHours, surveySpec } from './payload-surveys'
import { farthestCornerM, planSurveyRoute, routeOver } from './survey-route'

/**
 * What a connected drone should do next.
 *
 * Asked on every check-in. The answer is one flight with its route, or the
 * one reason it stays where it is, which the farmer's page shows as a
 * sentence. Every gate that cannot be answered holds the drone: unknown
 * weather is not good weather, and a paper nobody recorded is not a paper.
 *
 * This clears a flight as far as the platform can see. The drone still runs
 * its own checks before it takes off (position, obstacles, airspace and other
 * traffic, none of which are known here) and may report the flight as failed.
 */

export const DRONE_HOLDS = [
  'stopped', 'maintenance', 'grounded', 'papers', 'papers_expired', 'inspection', 'battery_worn',
  'no_fields', 'nothing_due', 'no_outline', 'no_fly_unclear', 'no_position', 'too_far', 'charging', 'night', 'midday', 'weather', 'weather_unknown',
] as const
export type DroneHold = typeof DRONE_HOLDS[number]

/** Holds that end by themselves, against those somebody on the holding has to deal with. */
export const HOLDS_NEEDING_A_PERSON: ReadonlySet<DroneHold> = new Set<DroneHold>([
  'stopped', 'maintenance', 'grounded', 'papers', 'papers_expired', 'inspection', 'battery_worn', 'no_fields', 'no_outline', 'no_fly_unclear', 'no_position', 'too_far',
])

const READY_BATTERY_PERCENT = 80
/** Beyond this the way there and back uses the battery the field needs. */
const MAX_REACH_M = 5_000
/** Enough light to take the pictures and to be seen, not just the sun's rim. */
const MIN_SUN_DEG = 6
/** A drone leaving now has to be back before the sun is down, however short its route. */
const SHORTEST_ALLOWANCE_MINUTES = 45
/** On top of what the route takes: wind, and waiting for a clear landing. */
const ROUTE_RESERVE_MINUTES = 10
/** One in the air turns back this long before the sun is down. */
const HOME_BEFORE_DARK_MS = 10 * 60_000

export interface DroneFlight {
  missionId: number
  purpose: string
  field: { id: number, name: string, outline: { ring: LonLat[], holes: LonLat[][] } }
  /** `flown` lines of this flight are photographed already and left out of `lines`. */
  route: SurveyRoute & { flown: number }
}

export type DroneOrder = { flight: DroneFlight, hold: null } | { flight: null, hold: DroneHold }

/** A `drones` row; only what is read here. */
export interface DroneRow {
  id: number
  farm_id: number
  payload: string
  status: string | null
  serial_number: string | null
  callsign: string
  device_key_hash?: string | null
  battery_percent: number | null
  latitude: number | null
  longitude: number | null
  insurance_expires_at?: string | null
  operator_registration_id?: string | null
  flight_permit_ref?: string | null
  flight_permit_expires_at?: string | null
}

const hold = (reason: DroneHold): DroneOrder => ({ flight: null, hold: reason })
const over = (iso: string | null | undefined, now: Date): boolean => !iso || !(Date.parse(iso) > now.getTime())

/** The holding's own flight permit covers its drones; a drone's own one is looked at first. */
async function permitState(drone: DroneRow, now: Date): Promise<'valid' | 'expired' | 'missing'> {
  if (drone.flight_permit_ref && !over(drone.flight_permit_expires_at, now))
    return 'valid'
  const holding = await db.selectFrom('security_permits').select(['sora_permit_ref', 'sora_expires_at'])
    .where('farm_id', '=', drone.farm_id).where('superseded_by_id', 'is', null).executeTakeFirst()
  if (holding?.sora_permit_ref && !over(holding.sora_expires_at, now))
    return 'valid'
  return drone.flight_permit_ref || holding?.sora_permit_ref ? 'expired' : 'missing'
}

/** Whether the drone itself may fly at all, whatever is due and whatever the weather. */
async function aircraftHold(drone: DroneRow, now: Date): Promise<DroneHold | null> {
  if (!isHoldingFeatureEnabled('automated_flight_dispatch', drone.farm_id).enabled)
    return 'stopped'
  if (drone.status === 'maintenance')
    return 'maintenance'
  const serial = drone.serial_number ?? drone.callsign
  if (aircraftGrounded(drone.farm_id, serial) || hasOpenGroundingOccurrence(drone.farm_id, serial, now) || summarizeEasaOccurrences(drone.farm_id, now).overdue72hCount > 0)
    return 'grounded'
  const permit = await permitState(drone, now)
  if (!drone.operator_registration_id || !drone.insurance_expires_at || permit === 'missing')
    return 'papers'
  if (over(drone.insurance_expires_at, now) || permit === 'expired')
    return 'papers_expired'
  const asset = fleetAssetFromDrone(drone as unknown as Record<string, unknown>)
  if (asset.unrecorded.includes('inspection') || asset.hoursSinceLastInspection >= asset.inspectionIntervalHours)
    return 'inspection'
  if (asset.unrecorded.includes('battery_cycles') || asset.batteryCycles >= asset.maxBatteryCycles)
    return 'battery_worn'
  // Whatever else the logbook grounds it for.
  return evaluateAssetAirworthiness(asset, now).dispatchPermitted ? null : 'maintenance'
}

function outlineOf(raw: unknown): { ring: LonLat[], holes: LonLat[][] } | null {
  try {
    const world = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(world?.ring) && world.ring.length >= 3 ? { ring: world.ring, holes: Array.isArray(world.holes) ? world.holes : [] } : null
  }
  catch {
    return null
  }
}

/**
 * The flights a drone could take, in the order it takes them: the one it
 * already has, then those due, soonest first. What is not due yet comes last.
 * The farmer's page shows the first of these, so it names what is flown next.
 */
export async function openFlights(drone: { id: number, farm_id: number, payload: string }, now: Date) {
  const purposes = flyableSurveys(drone.payload)
  if (purposes.length === 0)
    return []
  const rows = await db.selectFrom('missions').innerJoin('fields', 'fields.id', '=', 'missions.field_id')
    .select(['missions.id as id', 'missions.purpose as purpose', 'missions.status as status', 'missions.drone_id as drone_id', 'missions.planned_from as planned_from', 'missions.route_progress as route_progress',
      'fields.id as field_id', 'fields.name as field_name', 'fields.world_geometry as world_geometry', 'fields.exclusions as exclusions'])
    .where('missions.farm_id', '=', drone.farm_id)
    .where('missions.status', 'in', ['scheduled', 'flying'])
    .where('missions.purpose', 'in', purposes)
    .where('fields.farm_id', '=', drone.farm_id)
    .where('fields.status', '=', 'active')
    .where('fields.deleted_at', 'is', null)
    .orderBy('missions.id', 'asc').execute() as Array<Record<string, unknown>>
  const today = isoToWallDay(now.toISOString())
  return rows
    .map((row) => {
      const own = row.status === 'flying' && Number(row.drone_id) === drone.id
      return { row, own, due: own || (row.status === 'scheduled' && String(row.planned_from ?? '') <= today) }
    })
    .filter(flight => flight.own || flight.row.status === 'scheduled')
    // A day the farmer asked for goes before what the calendar put there.
    .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.due) - Number(a.due)
      || String(a.row.planned_from || '9').localeCompare(String(b.row.planned_from || '9')) || Number(a.row.id) - Number(b.row.id))
}

interface RouteProgress { basis: string, lines: Array<[LonLat, LonLat]>, flown: number }

function progressOf(raw: unknown): RouteProgress | null {
  try {
    const progress = JSON.parse(String(raw ?? 'null'))
    return progress && typeof progress.basis === 'string' && Array.isArray(progress.lines) && Number.isInteger(progress.flown) ? progress : null
  }
  catch {
    return null
  }
}

/**
 * The route over a field: what is left of the one handed out before, or a new
 * one when there is none or the ground it was planned for has changed.
 */
function routeFor(row: Record<string, unknown>, outline: { ring: LonLat[], holes: LonLat[][] }, dock: LonLat, spec: SurveySpec): { route: SurveyRoute & { flown: number }, progress: RouteProgress } | null {
  const basis = sha256Hex(canonicalJson({ outline, spec }))
  const before = progressOf(row.route_progress)
  if (before?.basis === basis) {
    // The last line stays until the result is in: a flight without lines is none.
    const flown = Math.max(0, Math.min(before.flown, before.lines.length - 1))
    const rest = routeOver(before.lines.slice(flown), outline, dock, spec)
    return rest ? { route: { ...rest, flown }, progress: before } : null
  }
  const route = planSurveyRoute(outline, dock, spec)
  return route ? { route: { ...route, flown: 0 }, progress: { basis, lines: route.lines, flown: 0 } } : null
}

/** Remember how far a drone got, so the next time it is handed only the rest. A report never takes lines back. */
export async function noteLinesFlown(drone: DroneRow, missionId: number, linesFlown: number): Promise<void> {
  const mine = () => db.selectFrom('missions').select(['route_progress']).where('id', '=', missionId)
    .where('farm_id', '=', drone.farm_id).where('drone_id', '=', drone.id).where('status', '=', 'flying')
  const progress = progressOf((await mine().executeTakeFirst())?.route_progress)
  if (!progress || linesFlown <= progress.flown)
    return
  await db.updateTable('missions').set({ route_progress: JSON.stringify({ ...progress, flown: Math.min(linesFlown, progress.lines.length) }) })
    .where('id', '=', missionId).where('farm_id', '=', drone.farm_id).where('drone_id', '=', drone.id).where('status', '=', 'flying').execute()
}

/**
 * Pick the drone's next flight and hand it over, or say what holds it.
 *
 * A flight already handed to this drone is handed out again until its result
 * is in, so a lost answer or a landing to recharge costs nothing.
 */
export async function nextOrder(drone: DroneRow, options: { now?: Date, fetchImpl?: typeof fetch } = {}): Promise<DroneOrder> {
  const now = options.now ?? new Date()
  const grounded = await aircraftHold(drone, now)
  if (grounded)
    return hold(grounded)

  const field = await db.selectFrom('fields').select(['id']).where('farm_id', '=', drone.farm_id).where('status', '=', 'active').where('deleted_at', 'is', null).executeTakeFirst()
  if (!field)
    return hold('no_fields')
  const due = (await openFlights(drone, now)).filter(flight => flight.due).map(flight => flight.row)
  if (due.length === 0)
    return hold('nothing_due')
  const outlined = due.flatMap((row) => {
    const outline = outlineOf(row.world_geometry)
    return outline ? [{ row, outline }] : []
  })
  if (outlined.length === 0)
    return hold('no_outline')
  const drawn = outlined.flatMap(({ row, outline }) => {
    const exclusions = groundExclusions(row)
    return exclusions ? [{ row, outline: { ring: outline.ring, holes: [...outline.holes, ...exclusions] } }] : []
  })
  if (drawn.length === 0)
    return hold('no_fly_unclear')
  if (drone.latitude == null || drone.longitude == null)
    return hold('no_position')
  const dock: LonLat = [Number(drone.longitude), Number(drone.latitude)]
  const spec = surveySpec(drone.payload)
  const near = drawn.filter(flight => farthestCornerM(flight.outline.ring, dock) <= MAX_REACH_M)
  if (near.length === 0)
    return hold('too_far')

  if (drone.status === 'charging' || Number(drone.battery_percent ?? 0) < READY_BATTERY_PERCENT)
    return hold('charging')
  // Everything within reach shares the drone's own light and weather.
  const lightAfter = (minutes: number) => sunElevationDeg(new Date(now.getTime() + minutes * 60_000), dock[1], dock[0]) >= 0
  if (sunElevationDeg(now, dock[1], dock[0]) < MIN_SUN_DEG || !lightAfter(SHORTEST_ALLOWANCE_MINUTES))
    return hold('night')
  if (!inSolarHours(drone.payload, dock[0], now))
    return hold('midday')
  const weather = await fetchFieldWeather(dock[1], dock[0], { live: true, now, fetchImpl: options.fetchImpl })
  if (!weather.operational)
    return hold('weather_unknown')
  // Pictures taken in the rain show nothing, so any rain keeps it home.
  if (!weather.flightWindow.scoutingPermitted || weather.precipitationMmH > 0)
    return hold('weather')

  let tooLateFor = 0
  for (const { row, outline } of near) {
    const planned = routeFor(row, outline, dock, spec)
    if (!planned)
      continue
    const { route, progress } = planned
    // A large field takes longer than the light lasts: a smaller one may still fit in today.
    if (!lightAfter(route.estimatedMinutes + ROUTE_RESERVE_MINUTES)) {
      tooLateFor++
      continue
    }
    // Taken only while it is still scheduled, or still this drone's: called off, halted or given to another drone, it is gone.
    // And only by a drone that is still on the holding: it may have been taken off while the weather was read.
    const taken = await inTransaction(async (trx) => {
      const linked = await trx.selectFrom('drones').select(['device_key_hash']).where('id', '=', drone.id).where('farm_id', '=', drone.farm_id).executeTakeFirst()
      if (!linked || (drone.device_key_hash !== undefined && linked.device_key_hash !== drone.device_key_hash))
        return 'unlinked'
      return await trx.updateTable('missions')
        .set({ status: 'flying', drone_id: drone.id, route_progress: JSON.stringify(progress), updated_at: now.toISOString() })
        .where('id', '=', Number(row.id)).where('farm_id', '=', drone.farm_id).where('status', '=', String(row.status) as any)
        .where(row.status === 'flying' ? 'drone_id' : 'farm_id', '=', row.status === 'flying' ? drone.id : drone.farm_id)
        .returning(['id']).executeTakeFirst()
    }, sqliteWriteOptions())
    if (taken === 'unlinked')
      return hold('nothing_due')
    if (!taken)
      continue
    return {
      hold: null,
      flight: { missionId: Number(row.id), purpose: String(row.purpose), field: { id: Number(row.field_id), name: String(row.field_name), outline }, route },
    }
  }
  return hold(tooLateFor > 0 ? 'night' : 'no_outline')
}

/**
 * Whether a drone in the air has to turn back: its flight was halted or
 * closed, automatic flights were switched off while it was out, or the light
 * is about to go. A route it does not finish today is finished tomorrow.
 */
export async function mustReturn(drone: DroneRow, missionId: number | undefined, now = new Date()): Promise<boolean> {
  if (!isHoldingFeatureEnabled('automated_flight_dispatch', drone.farm_id).enabled)
    return true
  if (missionId === undefined)
    return true
  if (drone.latitude != null && drone.longitude != null && sunElevationDeg(new Date(now.getTime() + HOME_BEFORE_DARK_MS), Number(drone.latitude), Number(drone.longitude)) < 0)
    return true
  const mission = await db.selectFrom('missions').select(['status']).where('id', '=', missionId)
    .where('farm_id', '=', drone.farm_id).where('drone_id', '=', drone.id).executeTakeFirst()
  return mission?.status !== 'flying'
}
