import type { SensorTriggerSignal } from './fusion'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import PerimeterZone from '../../Models/PerimeterZone'
import { fanOutSecurityEvent } from './fanout'
import { ingestSecurityTriggers } from './incident-ingest'
import { OPEN_INCIDENT_STATUSES } from './incident-record'
import { resolveSecurityMode } from './modes'

interface HeartbeatSensor { id: number, status: string | null, name: string | null, zone_label: string | null, ups_on_battery: number | boolean | null }

/** A power cut still being worked is not raised again within this time, whichever unit reports it next. */
const POWER_CUT_REPEAT_MS = 60 * 60_000

/** Raise one power-cut incident for the units that just went over to their battery. */
async function raisePowerCut(farmId: number, units: HeartbeatSensor[], now: Date): Promise<void> {
  if (units.length === 0)
    return
  const known = await db.selectFrom('security_incidents').select(['id'])
    .where('farm_id', '=', farmId)
    .where('threat_kind', '=', 'power_cut')
    .where('status', 'in', [...OPEN_INCIDENT_STATUSES])
    .where('created_at', '>', new Date(now.getTime() - POWER_CUT_REPEAT_MS).toISOString())
    .limit(1).executeTakeFirst()
  if (known)
    return
  await ingestSecurityTriggers(farmId, {
    signals: units.slice(0, 4).map(unit => ({
      sensorId: Number(unit.id),
      sensorName: String(unit.name ?? 'UPS'),
      kind: 'ups_power' as const,
      zoneLabel: String(unit.zone_label ?? 'Yard'),
      subject: 'mains_power_loss',
      confidence: 0.99,
    })),
  }, now)
}

/**
 * Record heartbeats an edge dock reported for its holding's sensors. A sensor
 * of another holding is ignored and listed as unknown. A sensor the watchdog
 * flagged offline comes back online; one marked tampered or in maintenance
 * keeps that status until someone clears it.
 */
export async function recordSensorHeartbeats(
  farmId: number,
  beats: Array<{ sensorId: number, reading?: string, batteryPercent?: number, upsOnBattery?: boolean }>,
  now = new Date(),
): Promise<{ recorded: number, backOnline: number, unknown: number[] }> {
  const nowIso = now.toISOString()
  const ids = [...new Set(beats.map(b => b.sensorId))]
  const owned = ids.length === 0
    ? []
    : await db.selectFrom('security_sensors').select(['id', 'status', 'name', 'zone_label', 'ups_on_battery']).where('farm_id', '=', farmId).where('id', 'in', ids).execute() as HeartbeatSensor[]

  // Before the reading is stored: if raising the alarm fails the dock sends
  // the beat again, and it still reads as a change.
  const onBattery = new Set(beats.filter(beat => beat.upsOnBattery).map(beat => beat.sensorId))
  await raisePowerCut(farmId, owned.filter(row => onBattery.has(Number(row.id)) && !row.ups_on_battery), now)

  const statusById = new Map(owned.map(row => [Number(row.id), String(row.status ?? 'online')]))
  let recorded = 0
  let backOnline = 0
  for (const beat of beats) {
    const status = statusById.get(beat.sensorId)
    if (status === undefined)
      continue
    const values: Record<string, unknown> = { last_heartbeat_at: nowIso, updated_at: nowIso }
    if (status === 'offline')
      values.status = 'online'
    if (beat.reading !== undefined)
      values.last_reading = beat.reading
    if (beat.batteryPercent !== undefined)
      values.battery_percent = beat.batteryPercent
    if (beat.upsOnBattery !== undefined)
      values.ups_on_battery = beat.upsOnBattery ? 1 : 0
    await db.updateTable('security_sensors').set(values as any).where('id', '=', beat.sensorId).where('farm_id', '=', farmId).execute()
    recorded++
    if (status === 'offline') {
      backOnline++
      statusById.set(beat.sensorId, 'online')
    }
  }
  return { recorded, backOnline, unknown: ids.filter(id => !statusById.has(id)) }
}

/** Sensors lost within this long of each other count as one loss: docks report every few minutes, not together. */
const JAMMING_WINDOW_MINUTES = 30

/**
 * Flag sensors offline once their last heartbeat is older than the cutoff,
 * tell the holding which ones, and raise a possible-jamming incident when two
 * or more of its sensors fell silent within half an hour outside its
 * working-day mode. A sensor that has never reported is awaiting its first
 * contact, not offline: it is left alone. One holding's failure is reported
 * and the others go on.
 */
export async function checkSensorHeartbeats(now = new Date(), staleMinutes = 15): Promise<{ flaggedOffline: number, jammingAlerts: number, failedFarms: number }> {
  const cutoff = new Date(now.getTime() - staleMinutes * 60_000).toISOString()
  // One conditional update: a heartbeat that lands while the watchdog runs
  // moves last_heartbeat_at past the cutoff, and that sensor stays online.
  const droppedRows = await db.updateTable('security_sensors')
    .set({ status: 'offline', updated_at: now.toISOString() } as any)
    .where('status', '=', 'online')
    .where('last_heartbeat_at', 'is not', null)
    .where('last_heartbeat_at', '<=', cutoff)
    .returning(['id', 'farm_id', 'name', 'kind', 'zone_label'])
    .execute() as OfflineSensor[]

  // Every sensor that fell silent lately, not only this run's: a jammer that
  // takes them out one by one is seen, and so is one a failed run missed.
  const silentSince = new Date(now.getTime() - (staleMinutes + JAMMING_WINDOW_MINUTES) * 60_000).toISOString()
  const silentRows = await db.selectFrom('security_sensors').select(['id', 'farm_id', 'name', 'kind', 'zone_label'])
    .where('status', '=', 'offline')
    .where('last_heartbeat_at', '>', silentSince)
    .orderBy('id', 'asc').execute() as OfflineSensor[]

  const droppedByFarm = Map.groupBy(droppedRows, row => Number(row.farm_id))
  const silentByFarm = Map.groupBy(silentRows, row => Number(row.farm_id))
  let jammingAlerts = 0
  let failedFarms = 0
  for (const farmId of new Set([...droppedByFarm.keys(), ...silentByFarm.keys()])) {
    // Two separate things to tell: a failing jamming check must not cost the
    // holding the message about its sensors.
    const dropped = droppedByFarm.get(farmId)
    const steps = [
      async () => {
        if (!dropped)
          return
        try {
          await fanOutSecurityEvent('sensor.offline', { farm_id: farmId, sensors: dropped.map(({ id, name, kind, zone_label }) => ({ id, name, kind, zone_label })) }, { now })
        }
        catch (error) {
          // Nobody was told, so the next run has to find them again.
          await db.updateTable('security_sensors').set({ status: 'online' }).where('id', 'in', dropped.map(sensor => Number(sensor.id))).where('status', '=', 'offline').execute()
          throw error
        }
      },
      async () => {
        if (await raisePossibleJamming(farmId, silentByFarm.get(farmId) ?? [], silentSince, now))
          jammingAlerts++
      },
    ]
    let failed = false
    for (const step of steps) {
      try {
        await step()
      }
      catch (error) {
        failed = true
        log.error(`[security:watchdog] farm ${farmId} could not be worked through: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (failed)
      failedFarms++
  }
  return { flaggedOffline: droppedRows.length, jammingAlerts, failedFarms }
}

interface OfflineSensor { id: number, farm_id: number, name: string | null, kind: string, zone_label: string | null }

async function raisePossibleJamming(farmId: number, silent: OfflineSensor[], since: string, now: Date): Promise<boolean> {
  if (silent.length < 2)
    return false
  const zone = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  if (resolveSecurityMode(zone?.security_mode).id === 'working_day')
    return false
  const raised = await db.selectFrom('security_incidents').select(['id'])
    .where('farm_id', '=', farmId).where('threat_kind', '=', 'jamming').where('created_at', '>', since)
    .limit(1).executeTakeFirst()
  if (raised)
    return false
  await ingestSecurityTriggers(farmId, {
    signals: silent.slice(0, 4).map(sensor => ({
      sensorId: Number(sensor.id),
      sensorName: String(sensor.name ?? 'Sensor'),
      kind: sensor.kind as SensorTriggerSignal['kind'],
      zoneLabel: String(sensor.zone_label ?? 'Perimeter'),
      subject: 'comms_loss_possible_jamming',
      confidence: 0.94,
    })),
  }, now)
  return true
}
