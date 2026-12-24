import type { DroneHold } from './dispatch'
import { db } from '@stacksjs/database'
import { HOLDS_NEEDING_A_PERSON, openFlights } from './dispatch'
import { waitingClaim } from './link'
import { flyableSurveys } from './payload-surveys'

/** A drone reports every few minutes, so one that has been quiet this long is not coming back by itself. */
export const SILENT_AFTER_MS = 30 * 60_000

export interface ConnectedDrone {
  id: number
  callsign: string
  model: string
  serial: string
  payload: string
  batteryPercent: number
  lastSeenAt: string
  /** What the farmer is told: flying, silent, held (see `hold`) or ready. */
  state: 'flying' | 'silent' | 'held' | 'ready'
  hold: DroneHold | null
  needsPerson: boolean
  flightHours: number
  /** The flight it is on or takes next. */
  next: { field: string, purpose: string } | null
  planned: number
  last: { id: number, field: string, purpose: string, flownAt: string, findings: number } | null
  surveys: string[]
}

export interface DroneOverview {
  drones: ConnectedDrone[]
  waiting: ReturnType<typeof waitingClaim>
  /** Active fields without a surveyed outline: no drone can plan a route over them. */
  fieldsWithoutOutline: number
  fields: number
  /** Changes whenever the page has something new to say. */
  signature: string
}

export async function droneOverview(farmId: number, now = new Date()): Promise<DroneOverview> {
  const waiting = waitingClaim(farmId, now)
  const [rows, fields, capabilities] = await Promise.all([
    db.selectFrom('drones').selectAll().where('farm_id', '=', farmId).where('device_key_hash', 'is not', null).orderBy('id', 'asc').execute(),
    db.selectFrom('fields').select(['id', 'world_geometry']).where('farm_id', '=', farmId).where('status', '=', 'active').where('deleted_at', 'is', null).execute(),
    db.selectFrom('farm_capabilities').select(['feature_slug']).where('farm_id', '=', farmId).where('status', '=', 'active').execute(),
  ])
  const active = new Set(capabilities.map(row => String(row.feature_slug)))
  const drones: ConnectedDrone[] = []
  for (const row of rows) {
    const id = Number(row.id)
    const purposes = flyableSurveys(String(row.payload))
    const flights = (await openFlights({ id, farm_id: farmId, payload: String(row.payload) }, now)).map(flight => flight.row)
    const last = await db.selectFrom('missions').innerJoin('fields', 'fields.id', '=', 'missions.field_id')
      .select(['missions.id as id', 'missions.purpose as purpose', 'missions.flown_at as flown_at', 'fields.name as field'])
      .where('missions.farm_id', '=', farmId).where('missions.drone_id', '=', id).where('missions.status', '=', 'complete')
      .orderBy('missions.flown_at', 'desc').limit(1).executeTakeFirst() as Record<string, unknown> | undefined
    const findings = last
      ? (await db.selectFrom('detections').select(['id']).where('mission_id', '=', Number(last.id)).execute()).length
      : 0
    const next = flights[0]
    const hold = (row.hold_reason || null) as DroneHold | null
    const silent = !row.last_seen_at || now.getTime() - Date.parse(row.last_seen_at) > SILENT_AFTER_MS
    drones.push({
      id,
      callsign: String(row.callsign),
      model: String(row.model),
      serial: String(row.serial_number ?? ''),
      payload: String(row.payload),
      batteryPercent: Number(row.battery_percent ?? 0),
      lastSeenAt: String(row.last_seen_at ?? ''),
      state: silent ? 'silent' : row.status === 'in_flight' ? 'flying' : hold ? 'held' : 'ready',
      hold,
      needsPerson: silent || (hold !== null && HOLDS_NEEDING_A_PERSON.has(hold)),
      flightHours: Number(row.flight_hours ?? 0),
      next: next ? { field: String(next.field_name), purpose: String(next.purpose) } : null,
      planned: flights.length,
      last: last ? { id: Number(last.id), field: String(last.field), purpose: String(last.purpose), flownAt: String(last.flown_at ?? ''), findings } : null,
      surveys: purposes.filter(slug => active.has(slug)),
    })
  }
  return {
    drones,
    waiting,
    fields: fields.length,
    fieldsWithoutOutline: fields.filter(field => !field.world_geometry).length,
    signature: JSON.stringify([waiting?.code ?? '', waiting?.choices.length ?? 0, ...drones.map(drone => [drone.id, drone.state, drone.hold, drone.next, drone.planned, drone.last?.flownAt])]),
  }
}
