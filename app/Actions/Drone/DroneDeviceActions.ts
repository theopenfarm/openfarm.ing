import type { FlightResults } from '../../Support/flight-results'
import type { DroneRow } from '../../Support/drone/dispatch'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { mustReturn, nextOrder, noteLinesFlown } from '../../Support/drone/dispatch'
import { announceDrone, deviceKeyHash, parseDroneReport, printSetupCode, readSetupCode, reportedColumns, settleClaim } from '../../Support/drone/link'
import { holdingId } from '../../Support/farmer-ownership'
import { analyzeAndRecordFlightBlackbox, DuplicateFlightError } from '../../Support/fleet/flight-blackbox'
import { flightToRecord, parseFlightFrame, parseFlightTrack, saveFlightFrame, saveFlightTrack } from '../../Support/flight-recordings'
import { parseFlightResults, recordFlightResults } from '../../Support/flight-results'
import { readIdempotencyKey, runWithIdempotency } from '../../Support/notifications/dispatcher'
import { recordHoldingAudit } from '../../Support/security/holding-audit'

/**
 * The drone's own requests. It signs in with the key it made itself, and
 * only ever reaches the holding it was connected to.
 */

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization' }
const answer = (body: Record<string, unknown>, status = 200) => Response.json({ ok: status < 400, ...body }, { status, headers: PRIVATE_JSON })
const refuse = (status: number, message: string) => answer({ message }, status)

const CHECK_IN_SECONDS = { waiting: 60, idle: 300, flying: 15 }

/** How many drones may share one address, such as a farm's own router. */
const DRONES_PER_ADDRESS = 10

/**
 * Each drone has its own allowance, so a busy one does not silence the others
 * behind the same router. The address has a ceiling of its own, because a key
 * costs nothing to make up.
 */
async function limitDevice(name: string, perMinute: number, keyHash: string | null): Promise<void> {
  await rateLimit(name, perMinute * DRONES_PER_ADDRESS).per('minute')
  if (keyHash)
    await rateLimit(`${name}-device`, perMinute, { identity: keyHash }).per('minute')
}

function linkedDrone(keyHash: string) {
  return db.selectFrom('drones').selectAll().where('device_key_hash', '=', keyHash).executeTakeFirst()
}

/**
 * `POST /api/drones/check-in`
 *
 * The one request a drone repeats for its whole life: before it is connected
 * it announces itself, and afterwards the answer is its next flight with the
 * route, or why it stays where it is.
 */
export const DroneCheckInAction = new Action({
  name: 'DroneCheckInAction',
  description: 'A drone reports its state and gets its next flight, or why it waits',
  method: 'POST',

  async handle(request: RequestInstance) {
    const keyHash = deviceKeyHash((request as unknown as { headers?: Headers }).headers)
    await limitDevice('drone-check-in', 30, keyHash)
    if (!keyHash)
      return refuse(401, 'Send the drone\'s own key as a bearer token of 32 to 256 characters.')

    const body = (request as unknown as { jsonBody?: Record<string, unknown> }).jsonBody
    let report: ReturnType<typeof parseDroneReport>
    try {
      report = parseDroneReport(body)
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return refuse(422, error.message)
    }
    const code = readSetupCode(body?.setup_code)
    const now = new Date()

    let drone = await linkedDrone(keyHash)
    if (!drone) {
      if (!code)
        return refuse(422, 'setup_code must be the 8 characters printed on the drone.')
      const announced = await announceDrone(keyHash, code, report, now)
      if (announced.status === 'code_in_use')
        return refuse(409, 'Another drone announces itself with this setup code.')
      if (!('droneId' in announced))
        return answer({ status: 'waiting', setupCode: printSetupCode(code), nextCheckInSeconds: CHECK_IN_SECONDS.waiting })
      recordHoldingAudit(await farmOf(announced.droneId), { actor: `drone:${announced.droneId}`, action: 'drone.connected', target: `drone:${announced.droneId}`, metadata: { serial: report.serial } })
      drone = await linkedDrone(keyHash)
      if (!drone)
        return refuse(409, 'The drone was disconnected.')
    }
    else if (code) {
      await settleClaim(Number(drone.farm_id), keyHash, code, report, now)
    }

    // The farmer may have disconnected it since it was looked up. Then nothing it says counts any more.
    const heard = await db.updateTable('drones').set(reportedColumns(report, now)).where('id', '=', Number(drone.id)).where('device_key_hash', '=', keyHash).returning(['id']).executeTakeFirst()
    if (!heard)
      return refuse(409, 'The drone was disconnected.')
    const current = { ...drone, ...reportedColumns(report, now), id: Number(drone.id), farm_id: Number(drone.farm_id) } as unknown as DroneRow
    const connected = { status: 'connected', drone: { id: current.id, callsign: current.callsign } }

    if (report.missionId !== undefined && report.linesFlown !== undefined)
      await noteLinesFlown(current, report.missionId, report.linesFlown)

    if (report.state === 'in_flight') {
      const returnHome = await mustReturn(current, report.missionId, now)
      await db.updateTable('drones').set({ hold_reason: null }).where('id', '=', current.id).where('device_key_hash', '=', keyHash).execute()
      if (report.missionId) {
        void (async () => {
          const { buildFlightActivityState, publishLiveActivityUpdate } = await import('../../Support/notifications/live-activity')
          const mRow = await Promise.resolve(
            db.selectFrom('missions')
              .leftJoin('fields', 'fields.id', 'missions.field_id')
              .select(['missions.purpose as purpose', 'fields.name as field_name'] as never)
              .where('missions.id' as never, '=', report.missionId)
              .where('missions.farm_id' as never, '=', current.farm_id)
              .executeTakeFirst() as Promise<{ purpose?: unknown, field_name?: unknown } | undefined>,
          ).catch(() => undefined)
          const fieldName = String(mRow?.field_name ?? `Field`)
          const purposeLabel = String(mRow?.purpose ?? 'scouting').replace(/-/g, ' ')
          const state = buildFlightActivityState({
            farmId: current.farm_id,
            flightId: report.missionId!,
            fieldName,
            purposeLabel,
            status: 'in_progress',
          })
          await publishLiveActivityUpdate({
            farmId: current.farm_id,
            kind: 'flight',
            entityId: String(report.missionId!),
            title: `${current.callsign} · ${fieldName}`,
            href: `/dashboard/flights?farm=${current.farm_id}`,
            event: 'update',
            state,
          })
        })().catch(() => {})
      }
      return answer({ ...connected, returnHome, flight: null, hold: null, nextCheckInSeconds: CHECK_IN_SECONDS.flying })
    }

    const order = await nextOrder(current, { now })
    await db.updateTable('drones').set({ hold_reason: order.hold }).where('id', '=', current.id).where('device_key_hash', '=', keyHash).execute()
    return answer({ ...connected, returnHome: false, ...order, nextCheckInSeconds: order.flight ? CHECK_IN_SECONDS.flying : CHECK_IN_SECONDS.idle })
  },
})

async function farmOf(droneId: number): Promise<number> {
  const row = await db.selectFrom('drones').select(['farm_id']).where('id', '=', droneId).executeTakeFirst()
  return Number(row?.farm_id)
}

const TELEMETRY = {
  maxCellVoltageSagV: 'max_cell_voltage_sag_v',
  maxMotorTempDeltaC: 'max_motor_temp_delta_c',
  rmsVibrationMs2: 'rms_vibration_ms2',
  rtkFixLossPercent: 'rtk_fix_loss_percent',
  minBatteryReservePercent: 'min_battery_reserve_percent',
} as const

/** What the logbook needs of a flight that took place. A flight without it cannot be logged, so it is asked for. */
function parseTelemetry(raw: unknown): Record<keyof typeof TELEMETRY, number> {
  const sent = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return Object.fromEntries(Object.entries(TELEMETRY).map(([key, name]) => {
    const value = sent[name]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
      throw new RangeError(`telemetry.${name} must be a number of zero or more.`)
    return [key, value]
  })) as Record<keyof typeof TELEMETRY, number>
}

/**
 * `POST /api/drones/flights/{id}/results`
 *
 * Closes the flight the drone was handed. A flight that took place is entered
 * in the logbook as well, and a reading out of bounds grounds the drone.
 */
export const DroneFlightResultsAction = new Action({
  name: 'DroneFlightResultsAction',
  description: 'A drone closes its flight with the outcome, the findings and its logbook readings',
  method: 'POST',

  async handle(request: RequestInstance) {
    const keyHash = deviceKeyHash((request as unknown as { headers?: Headers }).headers)
    await limitDevice('drone-flight-results', 30, keyHash)
    const drone = keyHash ? await linkedDrone(keyHash) : null
    if (!drone)
      return refuse(401, 'This drone is not connected to a holding.')
    const [droneId, farmId] = [Number(drone.id), Number(drone.farm_id)]
    const missionId = holdingId(request.getParam('id'))
    const mission = missionId
      ? await db.selectFrom('missions').select(['purpose']).where('id', '=', missionId).where('farm_id', '=', farmId).where('drone_id', '=', droneId).executeTakeFirst()
      : null
    if (!missionId || !mission)
      return refuse(404, 'This drone was not given that flight.')

    const body = (request as unknown as { jsonBody?: Record<string, unknown> }).jsonBody
    let results: FlightResults
    let telemetry: ReturnType<typeof parseTelemetry> | null
    try {
      results = parseFlightResults(body)
      if (results.outcome === 'complete' && results.durationMinutes <= 0)
        throw new RangeError('duration_minutes must be more than zero for a completed flight.')
      telemetry = results.outcome === 'complete' || body?.telemetry ? parseTelemetry(body?.telemetry) : null
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return refuse(422, error.message)
    }

    return await runWithIdempotency({
      scope: `drone-flight-results:${droneId}:${missionId}`,
      owner: { farmId },
      key: readIdempotencyKey(request as unknown as { headers?: Headers | null }),
      payload: { results, telemetry },
      ttlSeconds: 86_400,
      execute: async () => {
        const serial = String(drone.serial_number ?? drone.callsign)
        // The logbook first: a flight that took place is logged even if its results are refused.
        let grounded = false
        if (telemetry) {
          const now = new Date()
          try {
            grounded = analyzeAndRecordFlightBlackbox({
              farmId,
              assetSerial: serial,
              missionPurpose: String(mission.purpose),
              durationMinutes: results.durationMinutes || Number(body?.duration_minutes) || 0,
              flightId: `mission-${missionId}`,
              // A drone's clock may run ahead by a moment; the logbook takes no future flight.
              flownAt: Date.parse(results.flownAt) > now.getTime() ? now.toISOString() : results.flownAt,
              ...telemetry,
            }, now).groundingRequired
          }
          catch (error) {
            if (!(error instanceof DuplicateFlightError))
              throw error
          }
        }
        const recorded = await recordFlightResults(farmId, missionId, results)
        if (!recorded.ok)
          return refuse(recorded.status, recorded.message)
        recordHoldingAudit(farmId, {
          actor: `drone:${droneId}`,
          action: 'flight.results',
          target: `mission:${missionId}`,
          metadata: { outcome: recorded.status, findings: recorded.findings, forReview: recorded.forReview },
        })
        return answer({ data: { missionId, ...recorded, ok: undefined, grounded } })
      },
    })
  },
})

type DeviceRequest = RequestInstance & { headers?: Headers, jsonBody?: Record<string, unknown> }

/** The drone sending this and the flight it recorded, or the answer that refuses it. */
async function recordedFlight(request: DeviceRequest): Promise<{ farmId: number, missionId: number } | Response> {
  const keyHash = deviceKeyHash(request.headers)
  const drone = keyHash ? await linkedDrone(keyHash) : null
  if (!drone)
    return refuse(401, 'This drone is not connected to a holding.')
  const missionId = holdingId(request.getParam('id'))
  const flight = missionId ? await flightToRecord(Number(drone.farm_id), Number(drone.id), missionId) : null
  return flight ? { farmId: Number(drone.farm_id), missionId: flight.id } : refuse(404, 'This drone was not given that flight, or it has not left yet.')
}

/** Run `read`, turning what it finds wrong with the request into a 422. */
function readOr422<T>(read: () => T): T | Response {
  try {
    return read()
  }
  catch (error) {
    if (!(error instanceof RangeError))
      throw error
    return refuse(422, error.message)
  }
}

/**
 * `POST /api/drones/flights/{id}/track`
 *
 * Where the drone was, second by second, so the flight can be replayed. Sent
 * once after landing. Sending it again is harmless: a longer track replaces a
 * shorter one.
 */
export const DroneFlightTrackAction = new Action({
  name: 'DroneFlightTrackAction',
  description: 'A drone sends the track of its flight for the replay',
  method: 'POST',

  async handle(request: RequestInstance) {
    await limitDevice('drone-flight-track', 30, deviceKeyHash((request as unknown as { headers?: Headers }).headers))
    const sent = request as unknown as DeviceRequest
    const flight = await recordedFlight(sent)
    if (flight instanceof Response)
      return flight
    const track = readOr422(() => parseFlightTrack(sent.jsonBody))
    if (track instanceof Response)
      return track
    return answer({ data: { missionId: flight.missionId, ...await saveFlightTrack(flight.farmId, flight.missionId, track) } })
  },
})

/**
 * `POST /api/drones/flights/{id}/frames`
 *
 * One picture from the drone's camera with the second and place it was taken.
 * The drone sends them one at a time, so a weak connection loses one picture
 * and not all of them; one that arrived before is answered as `repeated`.
 */
export const DroneFlightFrameAction = new Action({
  name: 'DroneFlightFrameAction',
  description: 'A drone sends one picture its camera took during a flight',
  method: 'POST',

  async handle(request: RequestInstance) {
    await limitDevice('drone-flight-frame', 240, deviceKeyHash((request as unknown as { headers?: Headers }).headers))
    const sent = request as unknown as DeviceRequest
    const flight = await recordedFlight(sent)
    if (flight instanceof Response)
      return flight
    const frame = readOr422(() => parseFlightFrame(sent.jsonBody))
    if (frame instanceof Response)
      return frame
    const saved = await saveFlightFrame(flight.farmId, flight.missionId, frame)
    return saved === 'conflict'
      ? refuse(409, 'Another picture of this flight already has this sequence number.')
      : answer({ data: { missionId: flight.missionId, sequence: frame.sequence, status: saved } }, saved === 'stored' ? 201 : 200)
  },
})
