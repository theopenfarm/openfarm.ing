import type { DronePayload } from './payload-surveys'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { isUniqueViolation } from '@stacksjs/orm'
import { planCapabilityFlights } from '../../Jobs/ScheduleCapabilityFlights'
import { opsKvDelete, opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'
import { inTransaction } from '../transaction'
import { DRONE_PAYLOADS, startingSurveys } from './payload-surveys'

/**
 * Connecting a drone to a holding.
 *
 * The farmer gives one thing: the setup code printed on the drone or its dock.
 * The drone announces itself with the same code and tells the rest (what it
 * is, what camera it carries, its papers), so nothing about it is typed in.
 * Either side may come first. Whichever comes second completes the
 * connection, and the drone's surveys and first flights are planned at once.
 *
 * The drone signs in with a key it made itself and keeps. Only its hash is
 * stored here.
 */

/** Drones that announced themselves and that nobody has connected yet, by the hash of their code. */
const NS_WAITING = 'drone_link:waiting'
/** Codes a holding entered before the drone was heard from, by the hash of the code. */
const NS_CLAIM = 'drone_link:claim'
/** A drone checks in every minute while it waits, so one that is gone longer is switched off. */
const WAITING_TTL_SECONDS = 15 * 60
const CLAIM_TTL_SECONDS = 14 * 86_400

/** No I, L, O or U: a code is read off a sticker, often in poor light. */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/

export const DRONE_STATES = ['docked', 'charging', 'in_flight', 'maintenance'] as const
export type DroneState = typeof DRONE_STATES[number]

export interface DroneReport {
  serial: string
  model: string
  payload: DronePayload
  state: DroneState
  batteryPercent: number
  /** The flight it is on or was last handed. */
  missionId?: number
  latitude?: number
  longitude?: number
  flightHours?: number
  hoursSinceInspection?: number
  batteryCycles?: number
  operatorRegistrationId?: string
  insuranceExpiresAt?: string
  flightPermitRef?: string
  flightPermitExpiresAt?: string
}

interface WaitingDrone { keyHash: string, report: DroneReport }
interface DroneClaim { farmId: number, userId: number, code: string, claimedAt: string }

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

/** A setup code as printed, however it was typed: `k7m2 9qxd`, `K7M2-9QXD`, an O for a zero. Null when it is not one. */
export function readSetupCode(raw: unknown): string | null {
  const code = String(raw ?? '').toUpperCase().replace(/[\s-]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return CODE_PATTERN.test(code) ? code : null
}

export function printSetupCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** The key a drone signs in with, hashed. Null when the header carries none long enough to be a secret. */
export function deviceKeyHash(headers: Headers | null | undefined): string | null {
  const key = /^Bearer\s+(\S+)$/i.exec(headers?.get('authorization') ?? '')?.[1] ?? ''
  // `of_` starts the keys a holding issues; those never stand for a drone.
  return key.length >= 32 && key.length <= 256 && !key.startsWith('of_') ? sha256(key) : null
}

const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined => value === undefined || value === null ? undefined : read(value)

function text(name: string, max: number, min = 1) {
  return (value: unknown): string => {
    const clean = typeof value === 'string' ? value.trim() : ''
    if (clean.length < min || clean.length > max)
      throw new RangeError(`${name} must be text of ${min} to ${max} characters.`)
    return clean
  }
}

function number(name: string, min: number, max: number, whole = false) {
  return (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (whole && !Number.isInteger(value)))
      throw new RangeError(`${name} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}.`)
    return value
  }
}

function oneOf<T extends string>(name: string, allowed: readonly T[], value: unknown): T {
  if (!allowed.includes(value as T))
    throw new RangeError(`${name} must be one of ${allowed.join(', ')}.`)
  return value as T
}

/** The last moment of a calendar day, which is how long a paper dated that day holds. Null when it is no day. */
export function endOfDay(value: unknown): string | null {
  const day = typeof value === 'string' ? value.trim() : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
    return null
  const end = new Date(`${day}T23:59:59.000Z`)
  return Number.isFinite(end.getTime()) && end.toISOString().startsWith(day) ? end.toISOString() : null
}

function lastDay(name: string) {
  return (value: unknown): string => {
    const end = endOfDay(value)
    if (!end)
      throw new RangeError(`${name} must be a day, for example 2027-03-31.`)
    return end
  }
}

/** Read what a drone says about itself, or say which value is wrong. */
export function parseDroneReport(input: unknown): DroneReport {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new RangeError('The request body must be an object.')
  const body = input as Record<string, unknown>
  const papers = (body.papers ?? {}) as Record<string, unknown>
  if (typeof papers !== 'object' || Array.isArray(papers))
    throw new RangeError('papers must be an object.')
  const latitude = optional(body.latitude, number('latitude', -90, 90))
  const longitude = optional(body.longitude, number('longitude', -180, 180))
  if ((latitude === undefined) !== (longitude === undefined))
    throw new RangeError('Send latitude and longitude together.')
  return {
    serial: text('serial', 64)(body.serial),
    model: text('model', 80)(body.model),
    payload: oneOf('payload', DRONE_PAYLOADS, body.payload),
    state: oneOf('state', DRONE_STATES, body.state),
    batteryPercent: Math.round(number('battery_percent', 0, 100)(body.battery_percent)),
    missionId: optional(body.mission_id, number('mission_id', 1, Number.MAX_SAFE_INTEGER, true)),
    latitude,
    longitude,
    flightHours: optional(body.flight_hours, number('flight_hours', 0, 100_000)),
    hoursSinceInspection: optional(body.hours_since_inspection, number('hours_since_inspection', 0, 100_000)),
    batteryCycles: optional(body.battery_cycles, number('battery_cycles', 0, 100_000, true)),
    operatorRegistrationId: optional(papers.operator_registration_id, text('papers.operator_registration_id', 60, 5)),
    insuranceExpiresAt: optional(papers.insurance_until, lastDay('papers.insurance_until')),
    flightPermitRef: optional(papers.flight_permit, text('papers.flight_permit', 120, 3)),
    flightPermitExpiresAt: optional(papers.flight_permit_until, lastDay('papers.flight_permit_until')),
  }
}

/** The columns a report fills. What the drone left out keeps the value it had. */
export function reportedColumns(report: DroneReport, now: Date) {
  const sent = {
    battery_cycles: report.batteryCycles,
    flight_hours: report.flightHours,
    hours_since_inspection: report.hoursSinceInspection,
    operator_registration_id: report.operatorRegistrationId,
    insurance_expires_at: report.insuranceExpiresAt,
    flight_permit_ref: report.flightPermitRef,
    flight_permit_expires_at: report.flightPermitExpiresAt,
    // In the air it is somewhere over a field, not at its dock.
    ...(report.state === 'in_flight' ? {} : { latitude: report.latitude, longitude: report.longitude }),
  }
  return {
    ...Object.fromEntries(Object.entries(sent).filter(([, value]) => value !== undefined)) as { [K in keyof typeof sent]?: NonNullable<typeof sent[K]> },
    model: report.model,
    payload: report.payload,
    status: report.state,
    battery_percent: report.batteryPercent,
    last_seen_at: now.toISOString(),
    updated_at: now.toISOString(),
  }
}

/** A short name to tell two drones apart by, unique across every holding. */
function newCallsign(): string {
  return `OF-${Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')}`
}

async function saveConnectedDrone(farmId: number, keyHash: string, report: DroneReport, now: Date): Promise<number | null> {
  return inTransaction(async (trx) => {
    const holding = await trx.selectFrom('farms').select(['id']).where('id', '=', farmId).where('deleted_at', 'is', null).executeTakeFirst()
    if (!holding)
      return null
    const linked = await trx.selectFrom('drones').select(['id', 'farm_id']).where('device_key_hash', '=', keyHash).executeTakeFirst()
    if (linked)
      return Number(linked.farm_id) === farmId ? Number(linked.id) : null

    const columns = { ...reportedColumns(report, now), serial_number: report.serial, device_key_hash: keyHash, hold_reason: null }
    // The same drone coming back keeps its history. Only one nobody holds: a serial number proves nothing.
    const before = await trx.selectFrom('drones').select(['id']).where('farm_id', '=', farmId)
      .where('serial_number', '=', report.serial).where('device_key_hash', 'is', null).executeTakeFirst()
    if (before) {
      await trx.updateTable('drones').set(columns).where('id', '=', Number(before.id)).execute()
      return Number(before.id)
    }
    const created = await trx.insertInto('drones').values({
      uuid: randomUUID(),
      farm_id: farmId,
      callsign: newCallsign(),
      ...columns,
      created_at: now.toISOString(),
    }).returning(['id']).executeTakeFirst()
    return Number(created?.id) || null
  }, sqliteWriteOptions())
}

/**
 * Switch on what the drone's camera can do and book the first flights.
 *
 * A capability the holding has ever decided about, on or off, keeps that
 * decision. Safe to repeat: nothing is switched on or booked twice.
 */
export async function startDroneWork(farmId: number, payload: string, now = new Date()): Promise<void> {
  for (const survey of startingSurveys(payload)) {
    const decided = await db.selectFrom('farm_capabilities').select(['id']).where('farm_id', '=', farmId).where('feature_slug', '=', survey.slug).executeTakeFirst()
    if (decided)
      continue
    try {
      await db.insertInto('farm_capabilities').values({
        uuid: randomUUID(),
        farm_id: farmId,
        feature_slug: survey.slug,
        status: 'active',
        cadence_days: survey.cadenceDays,
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
      } as never).execute()
    }
    catch (error) {
      // Switched on in the meantime.
      if (!isUniqueViolation(error))
        throw error
    }
  }
  await planCapabilityFlights(now, farmId)
}

async function connect(farmId: number, codeHash: string, waiting: WaitingDrone, now: Date): Promise<number | null> {
  const droneId = await saveConnectedDrone(farmId, waiting.keyHash, waiting.report, now)
  if (droneId === null)
    return null
  await startDroneWork(farmId, waiting.report.payload, now)
  opsKvDelete(NS_WAITING, codeHash)
  opsKvDelete(NS_CLAIM, codeHash)
  return droneId
}

export type ClaimOutcome = { status: 'connected', droneId: number } | { status: 'waiting' } | { status: 'taken' }

/** The farmer's side: this code belongs to our drone. */
export async function claimDrone(farmId: number, userId: number, code: string, now = new Date()): Promise<ClaimOutcome> {
  const codeHash = sha256(code)
  const mine = opsKvTransaction(() => {
    const held = opsKvGet<DroneClaim>(NS_CLAIM, codeHash, now.getTime(), true)
    if (held && held.farmId !== farmId)
      return false
    // One at a time: a corrected typing error replaces the code it corrects.
    forgetClaim(farmId, now)
    opsKvSet<DroneClaim>(NS_CLAIM, codeHash, { farmId, userId, code, claimedAt: now.toISOString() }, CLAIM_TTL_SECONDS, now.getTime())
    return true
  })
  if (!mine)
    return { status: 'taken' }
  const waiting = opsKvGet<WaitingDrone>(NS_WAITING, codeHash, now.getTime())
  const droneId = waiting ? await connect(farmId, codeHash, waiting, now) : null
  return droneId === null ? { status: 'waiting' } : { status: 'connected', droneId }
}

/** The code this holding entered and whose drone has not been heard from yet. */
export function waitingClaim(farmId: number, now = new Date()): { code: string, claimedAt: string } | null {
  const claim = opsKvList<DroneClaim>(NS_CLAIM, now.getTime()).find(row => row.value.farmId === farmId)?.value
  return claim ? { code: claim.code, claimedAt: claim.claimedAt } : null
}

export function forgetClaim(farmId: number, now = new Date()): void {
  for (const row of opsKvList<DroneClaim>(NS_CLAIM, now.getTime())) {
    if (row.value.farmId === farmId)
      opsKvDelete(NS_CLAIM, row.key)
  }
}

/**
 * The drone's side, while nobody has connected it: remember that it is here,
 * and connect it when a holding already entered its code. `code_in_use` when
 * another drone announces itself with the same code.
 */
export async function announceDrone(keyHash: string, code: string, report: DroneReport, now = new Date()): Promise<{ status: 'waiting' | 'code_in_use' } | { status: 'connected', droneId: number }> {
  const codeHash = sha256(code)
  const announced = opsKvTransaction(() => {
    const other = opsKvGet<WaitingDrone>(NS_WAITING, codeHash, now.getTime(), true)
    if (other && other.keyHash !== keyHash)
      return false
    opsKvSet<WaitingDrone>(NS_WAITING, codeHash, { keyHash, report }, WAITING_TTL_SECONDS, now.getTime())
    return true
  })
  if (!announced)
    return { status: 'code_in_use' }
  const claim = opsKvGet<DroneClaim>(NS_CLAIM, codeHash, now.getTime())
  const droneId = claim ? await connect(claim.farmId, codeHash, { keyHash, report }, now) : null
  return droneId === null ? { status: 'waiting' } : { status: 'connected', droneId }
}

/** Finish a connection that was cut off halfway, or answer a code entered again for a drone that is already here. */
export async function settleClaim(farmId: number, keyHash: string, code: string, report: DroneReport, now = new Date()): Promise<void> {
  const codeHash = sha256(code)
  if (opsKvGet<DroneClaim>(NS_CLAIM, codeHash, now.getTime())?.farmId === farmId)
    await connect(farmId, codeHash, { keyHash, report }, now)
}

/**
 * Take a drone off the holding. Its logbook and flights stay; its key stops
 * working at once. Refused while it is in the air, so nobody loses contact
 * with a flying drone by clicking a button.
 */
export async function disconnectDrone(farmId: number, droneId: number, now = new Date()): Promise<'disconnected' | 'in_flight' | 'notfound'> {
  return inTransaction(async (trx) => {
    const drone = await trx.selectFrom('drones').select(['status']).where('id', '=', droneId).where('farm_id', '=', farmId).where('device_key_hash', 'is not', null).executeTakeFirst()
    if (!drone)
      return 'notfound'
    if (drone.status === 'in_flight')
      return 'in_flight'
    // A flight it was handed and never began goes back to being due.
    await trx.updateTable('missions').set({ status: 'failed', cancellation_reason: 'drone_disconnected', updated_at: now.toISOString() })
      .where('farm_id', '=', farmId).where('drone_id', '=', droneId).where('status', '=', 'flying').execute()
    await trx.updateTable('drones').set({ device_key_hash: null, status: 'offline', hold_reason: null, updated_at: now.toISOString() })
      .where('id', '=', droneId).execute()
    return 'disconnected'
  }, sqliteWriteOptions())
}
