import type { StoredCapability } from '../security/capability-links'
import { createStoredCapability, listStoredCapabilities, resolveStoredCapability, revokeStoredCapability } from '../security/capability-links'
import { opsKvList, opsKvSetIfAbsent } from '../sqlite-kv'

/**
 * Kitzrettung: the fawn finds of a thermal search before mowing, shared with
 * the hunters and volunteers who walk the field, at `/rescue/<token>`.
 *
 * The pins are the finds the farmer shares, never an example: a link with no
 * find is refused. Each pin is marked rescued once, by the first volunteer to
 * do so. The session is stored, so the farmer can end it early and erasing the
 * holding removes it and its rescue marks.
 */

export interface FawnPin {
  id: string
  label: string
  lat: number
  lon: number
  confidence: number
  thermalDeltaC: number | null
  rescued: boolean
  rescuedAt?: string
  rescuedBy?: string
}

export interface KitzrettungDetails {
  fieldId: number
  fieldName: string
  /** When mowing starts, if the farmer said; the page leaves it out otherwise. */
  mowStartsAt: string | null
  pins: Array<Omit<FawnPin, 'rescued' | 'rescuedAt' | 'rescuedBy'>>
}

export interface KitzrettungSession extends KitzrettungDetails {
  sessionId: string
  farmId: number
  expiresAt: string
  pins: FawnPin[]
}

export const NS_RESCUE_SESSIONS = 'wildlife:kitzrettung_sessions'
export const NS_RESCUE_MARKS = 'wildlife:kitzrettung_rescues'
export const RESCUE_LINK_MIN_SECONDS = 5 * 60
export const RESCUE_LINK_MAX_SECONDS = 24 * 3600
export const RESCUE_LINK_DEFAULT_SECONDS = 8 * 3600
export const RESCUE_LINK_MAX_PINS = 50

const SAFE_PIN_ID_RE = /^[\w.-]{1,32}$/
const FORBIDDEN_PIN_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function isValidPinId(id: string): boolean {
  return SAFE_PIN_ID_RE.test(id) && !FORBIDDEN_PIN_IDS.has(id)
}

/** A find to share: where it is, and what the camera saw. */
export interface FawnPinInput {
  id?: string
  label?: string
  lat: number
  lon: number
  confidence?: number
  thermalDeltaC?: number | null
}

export function createKitzrettungLink(baseUrl: string, input: {
  farmId: number
  fieldId: number
  fieldName: string
  mowStartsAt?: string | null
  pins: readonly FawnPinInput[]
  ttlSeconds?: number
  now?: Date
}): { url: string, token: string, session: StoredCapability<KitzrettungDetails> } {
  if (input.pins.length === 0)
    throw new RangeError('A rescue link needs at least one find.')
  if (input.pins.length > RESCUE_LINK_MAX_PINS)
    throw new RangeError(`A rescue link holds at most ${RESCUE_LINK_MAX_PINS} finds.`)
  const mowStartsAt = input.mowStartsAt ? Date.parse(input.mowStartsAt) : null
  if (mowStartsAt !== null && !Number.isFinite(mowStartsAt))
    throw new RangeError('The mowing start is not a valid time.')
  const seen = new Set<string>()
  const pins = input.pins.map((pin, index) => {
    const id = String(pin.id ?? `fawn-${index + 1}`).trim()
    if (!isValidPinId(id))
      throw new RangeError(`Invalid find id "${id}".`)
    if (seen.has(id))
      throw new RangeError(`Duplicate find id "${id}".`)
    if (!Number.isFinite(pin.lat) || Math.abs(pin.lat) > 90 || !Number.isFinite(pin.lon) || Math.abs(pin.lon) > 180 || (pin.lat === 0 && pin.lon === 0))
      throw new RangeError(`Find "${id}" has no valid position.`)
    seen.add(id)
    const confidence = Number(pin.confidence)
    const delta = pin.thermalDeltaC === null || pin.thermalDeltaC === undefined ? null : Number(pin.thermalDeltaC)
    return {
      id,
      label: String(pin.label ?? '').trim().slice(0, 80) || `#${index + 1}`,
      lat: pin.lat,
      lon: pin.lon,
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0,
      thermalDeltaC: delta !== null && Number.isFinite(delta) ? Math.max(0, Math.min(60, delta)) : null,
    }
  })
  const ttl = Math.max(RESCUE_LINK_MIN_SECONDS, Math.min(RESCUE_LINK_MAX_SECONDS, Math.floor(input.ttlSeconds ?? RESCUE_LINK_DEFAULT_SECONDS)))
  const details: KitzrettungDetails = {
    fieldId: input.fieldId,
    fieldName: String(input.fieldName ?? '').slice(0, 120),
    mowStartsAt: mowStartsAt === null ? null : new Date(mowStartsAt).toISOString(),
    pins,
  }
  const { token, capability } = createStoredCapability(NS_RESCUE_SESSIONS, input.farmId, details, ttl, input.now)
  return { url: `${baseUrl.replace(/\/$/, '')}/rescue/${token}`, token, session: capability }
}

function withMarks(capability: StoredCapability<KitzrettungDetails>, now: Date): KitzrettungSession {
  const prefix = `${capability.farmId}:${capability.id}:`
  const marks = new Map<string, { rescuedAt: string, rescuedBy: string }>()
  for (const row of opsKvList<{ rescuedAt: string, rescuedBy: string }>(NS_RESCUE_MARKS, now.getTime(), false, prefix))
    marks.set(row.key.slice(prefix.length), row.value)
  return {
    ...capability.payload,
    sessionId: capability.id,
    farmId: capability.farmId,
    expiresAt: capability.expiresAt,
    pins: capability.payload.pins.map((pin) => {
      const mark = marks.get(pin.id)
      return mark ? { ...pin, rescued: true, rescuedAt: mark.rescuedAt, rescuedBy: mark.rescuedBy } : { ...pin, rescued: false }
    }),
  }
}

export function verifyKitzrettungToken(token: string, now = new Date()): { valid: true, session: KitzrettungSession } | { valid: false, reason: 'invalid' | 'expired' } {
  const resolved = resolveStoredCapability<KitzrettungDetails>(NS_RESCUE_SESSIONS, token, now)
  return resolved.valid ? { valid: true, session: withMarks(resolved.capability, now) } : resolved
}

/**
 * Mark one find rescued. The first volunteer's mark stands: a second one
 * for the same find is refused rather than overwriting it.
 */
export function confirmFawnRescued(token: string, pinId: string, volunteerName: string, now = new Date()): { ok: true, session: KitzrettungSession } | { ok: false, reason: 'invalid' | 'expired' | 'unknown_pin' | 'already_rescued' } {
  if (!isValidPinId(pinId))
    return { ok: false, reason: 'unknown_pin' }
  const check = verifyKitzrettungToken(token, now)
  if (!check.valid)
    return { ok: false, reason: check.reason }
  if (!check.session.pins.some(pin => pin.id === pinId))
    return { ok: false, reason: 'unknown_pin' }
  const ttl = Math.max(60, Math.ceil((Date.parse(check.session.expiresAt) - now.getTime()) / 1000))
  const stored = opsKvSetIfAbsent(NS_RESCUE_MARKS, `${check.session.farmId}:${check.session.sessionId}:${pinId}`, {
    rescuedAt: now.toISOString(),
    rescuedBy: volunteerName.trim().slice(0, 80),
  }, ttl, now.getTime())
  if (!stored)
    return { ok: false, reason: 'already_rescued' }
  const refreshed = verifyKitzrettungToken(token, now)
  return refreshed.valid ? { ok: true, session: refreshed.session } : { ok: false, reason: refreshed.reason }
}

export function listKitzrettungLinks(farmId: number, now = new Date()): KitzrettungSession[] {
  return listStoredCapabilities<KitzrettungDetails>(NS_RESCUE_SESSIONS, farmId, now).map(item => withMarks(item, now))
}

export function revokeKitzrettungLink(farmId: number, sessionId: string): boolean {
  return revokeStoredCapability(NS_RESCUE_SESSIONS, farmId, sessionId)
}
