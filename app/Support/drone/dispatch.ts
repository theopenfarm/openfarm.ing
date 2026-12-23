import type { LonLat } from '../geospatial/parcel-import'
import type { SurveyRoute } from './survey-route'
import { db } from '@stacksjs/database'
import { sunElevationDeg } from '../agronomy/sunset'
import { fetchFieldWeather } from '../agronomy/weather-provider'
import { aircraftGrounded } from '../fleet/flight-blackbox'
import { evaluateAssetAirworthiness, fleetAssetFromDrone } from '../fleet/maintenance'
import { isoToWallDay } from '../local-time'
import { isHoldingFeatureEnabled } from '../security/feature-killswitch'
import { flyableSurveys, surveySpec } from './payload-surveys'
import { farthestCornerM, planSurveyRoute } from './survey-route'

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
  'no_fields', 'nothing_due', 'no_outline', 'no_position', 'too_far', 'charging', 'night', 'weather', 'weather_unknown',
] as const
export type DroneHold = typeof DRONE_HOLDS[number]

/** Holds that end by themselves, against those somebody on the holding has to deal with. */
export const HOLDS_NEEDING_A_PERSON: ReadonlySet<DroneHold> = new Set<DroneHold>([
  'stopped', 'maintenance', 'grounded', 'papers', 'papers_expired', 'inspection', 'battery_worn', 'no_fields', 'no_outline', 'no_position', 'too_far',
])

const READY_BATTERY_PERCENT = 80
/** Beyond this the way there and back uses the battery the field needs. */
const MAX_REACH_M = 5_000
/** Enough light to take the pictures and to be seen, not just the sun's rim. */
const MIN_SUN_DEG = 6
/** A drone leaving now has to be back before the sun is down. */
const FLIGHT_ALLOWANCE_MS = 45 * 60_000

export interface DroneFlight {
  missionId: number
  purpose: string
  field: { id: number, name: string, outline: { ring: LonLat[], holes: LonLat[][] } }
  route: SurveyRoute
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
  if (aircraftGrounded(drone.farm_id, drone.serial_number ?? drone.callsign))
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

/** The flights this drone could take, in order: the one it already has, then the one due soonest. */
async function openFlights(drone: DroneRow, now: Date) {
  const purposes = flyableSurveys(drone.payload)
  if (purposes.length === 0)
    return []
  const rows = await db.selectFrom('missions').innerJoin('fields', 'fields.id', '=', 'missions.field_id')
    .select(['missions.id as id', 'missions.purpose as purpose', 'missions.status as status', 'missions.drone_id as drone_id', 'missions.planned_from as planned_from',
      'fields.id as field_id', 'fields.name as field_name', 'fields.world_geometry as world_geometry'])
    .where('missions.farm_id', '=', drone.farm_id)
    .where('missions.status', 'in', ['scheduled', 'flying'])
    .where('missions.purpose', 'in', purposes)
    .where('fields.farm_id', '=', drone.farm_id)
    .where('fields.status', '=', 'active')
    .where('fields.deleted_at', 'is', null)
    .orderBy('missions.id', 'asc').execute() as Array<Record<string, unknown>>
  const today = isoToWallDay(now.toISOString())
  const own = (row: Record<string, unknown>) => row.status === 'flying' && Number(row.drone_id) === drone.id
  return rows
    .filter(row => own(row) || (row.status === 'scheduled' && String(row.planned_from ?? '') <= today))
    // A day the farmer asked for goes before what the calendar put there.
    .sort((a, b) => Number(own(b)) - Number(own(a)) || String(a.planned_from ?? '9').localeCompare(String(b.planned_from ?? '9')) || Number(a.id) - Number(b.id))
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
  const due = await openFlights(drone, now)
  if (due.length === 0)
    return hold('nothing_due')
  const drawn = due.flatMap((row) => {
    const outline = outlineOf(row.world_geometry)
    return outline ? [{ row, outline }] : []
  })
  if (drawn.length === 0)
    return hold('no_outline')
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
  if (sunElevationDeg(now, dock[1], dock[0]) < MIN_SUN_DEG || sunElevationDeg(new Date(now.getTime() + FLIGHT_ALLOWANCE_MS), dock[1], dock[0]) < 0)
    return hold('night')
  const weather = await fetchFieldWeather(dock[1], dock[0], { live: true, now, fetchImpl: options.fetchImpl })
  if (!weather.operational)
    return hold('weather_unknown')
  // Pictures taken in the rain show nothing, so any rain keeps it home.
  if (!weather.flightWindow.scoutingPermitted || weather.precipitationMmH > 0)
    return hold('weather')

  for (const { row, outline } of near) {
    const route = planSurveyRoute(outline, dock, spec)
    if (!route)
      continue
    if (row.status === 'scheduled') {
      // Taken only while it is still scheduled: called off, halted or given to another drone, it is gone.
      const taken = await db.updateTable('missions')
        .set({ status: 'flying', drone_id: drone.id, updated_at: now.toISOString() })
        .where('id', '=', Number(row.id)).where('farm_id', '=', drone.farm_id).where('status', '=', 'scheduled')
        .returning(['id']).executeTakeFirst()
      if (!taken)
        continue
    }
    return {
      hold: null,
      flight: { missionId: Number(row.id), purpose: String(row.purpose), field: { id: Number(row.field_id), name: String(row.field_name), outline }, route },
    }
  }
  return hold('no_outline')
}

/**
 * Whether a drone in the air has to turn back: its flight was halted or
 * closed, or automatic flights were switched off while it was out.
 */
export async function mustReturn(drone: DroneRow, missionId: number | undefined): Promise<boolean> {
  if (!isHoldingFeatureEnabled('automated_flight_dispatch', drone.farm_id).enabled)
    return true
  if (missionId === undefined)
    return true
  const mission = await db.selectFrom('missions').select(['status']).where('id', '=', missionId)
    .where('farm_id', '=', drone.farm_id).where('drone_id', '=', drone.id).executeTakeFirst()
  return mission?.status !== 'flying'
}
