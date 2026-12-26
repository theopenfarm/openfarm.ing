import type { StoredCapability } from '../security/capability-links'
import { requireFacts } from '../assessment-refusal'
import { roundUp } from '../limits'
import { createStoredCapability, listStoredCapabilities, resolveStoredCapability, revokeStoredCapability } from '../security/capability-links'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { opsKvList, opsKvSetIfAbsent } from '../sqlite-kv'

/**
 * Kitzrettung: the fawn finds of a thermal search before mowing, shared with
 * the hunters and volunteers who walk the field, at `/rescue/<token>`.
 *
 * Also provides the TierSchG §1/§17 & BJagdG pre-mowing due-diligence gate,
 * post-mowing basket release verification, and SHA-256 compliance proof.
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
  released?: boolean
  releasedAt?: string
  releasedBy?: string
}

export interface KitzrettungDetails {
  fieldId: number
  fieldName: string
  /** When mowing starts, if the farmer said; the page leaves it out otherwise. */
  mowStartsAt: string | null
  /** Optional thermal survey completion timestamp for 4-hour TierSchG staleness checks. */
  searchCompletedAt?: string | null
  /** Optional hunting tenant (Jagdpächter) notification confirmation (BJagdG). */
  huntingTenantNotified?: boolean
  pins: Array<Omit<FawnPin, 'rescued' | 'rescuedAt' | 'rescuedBy' | 'released' | 'releasedAt' | 'releasedBy'>>
}

export interface KitzrettungSession extends KitzrettungDetails {
  sessionId: string
  farmId: number
  expiresAt: string
  pins: FawnPin[]
}

export const NS_RESCUE_SESSIONS = 'wildlife:kitzrettung_sessions'
export const NS_RESCUE_MARKS = 'wildlife:kitzrettung_rescues'
export const NS_RESCUE_RELEASES = 'wildlife:kitzrettung_releases'
export const RESCUE_LINK_MIN_SECONDS = 5 * 60
export const RESCUE_LINK_MAX_SECONDS = 24 * 3600
export const RESCUE_LINK_DEFAULT_SECONDS = 8 * 3600
export const RESCUE_LINK_MAX_PINS = 50
/** Maximum hours between dawn thermal search end and mowing start before fawns may re-enter the meadow. */
export const KITZRETTUNG_MAX_MOW_DELAY_HOURS = 4
/** Maximum hours a rescued fawn may remain sheltered under a ventilated basket before release. */
export const KITZRETTUNG_MAX_BASKET_HOURS = 4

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
  const releases = new Map<string, { releasedAt: string, releasedBy: string }>()
  for (const row of opsKvList<{ releasedAt: string, releasedBy: string }>(NS_RESCUE_RELEASES, now.getTime(), false, prefix))
    releases.set(row.key.slice(prefix.length), row.value)
  return {
    ...capability.payload,
    sessionId: capability.id,
    farmId: capability.farmId,
    expiresAt: capability.expiresAt,
    pins: capability.payload.pins.map((pin) => {
      const mark = marks.get(pin.id)
      const rel = releases.get(pin.id)
      return {
        ...pin,
        rescued: Boolean(mark),
        ...(mark ? { rescuedAt: mark.rescuedAt, rescuedBy: mark.rescuedBy } : {}),
        ...(rel ? { released: true, releasedAt: rel.releasedAt, releasedBy: rel.releasedBy } : {}),
      }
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

/**
 * Confirm a boxed/sheltered fawn has been released back into cover after mowing
 * finishes (TierSchG §1 / §17 welfare duty against heatstroke or abandonment).
 */
export function confirmFawnReleased(token: string, pinId: string, volunteerName: string, now = new Date()): { ok: true, session: KitzrettungSession } | { ok: false, reason: 'invalid' | 'expired' | 'unknown_pin' | 'not_rescued' | 'already_released' } {
  if (!isValidPinId(pinId))
    return { ok: false, reason: 'unknown_pin' }
  const check = verifyKitzrettungToken(token, now)
  if (!check.valid)
    return { ok: false, reason: check.reason }
  const pin = check.session.pins.find(p => p.id === pinId)
  if (!pin)
    return { ok: false, reason: 'unknown_pin' }
  if (!pin.rescued)
    return { ok: false, reason: 'not_rescued' }
  const ttl = Math.max(60, Math.ceil((Date.parse(check.session.expiresAt) - now.getTime()) / 1000))
  const stored = opsKvSetIfAbsent(NS_RESCUE_RELEASES, `${check.session.farmId}:${check.session.sessionId}:${pinId}`, {
    releasedAt: now.toISOString(),
    releasedBy: volunteerName.trim().slice(0, 80),
  }, ttl, now.getTime())
  if (!stored)
    return { ok: false, reason: 'already_released' }
  const refreshed = verifyKitzrettungToken(token, now)
  return refreshed.valid ? { ok: true, session: refreshed.session } : { ok: false, reason: refreshed.reason }
}

export function listKitzrettungLinks(farmId: number, now = new Date()): KitzrettungSession[] {
  return listStoredCapabilities<KitzrettungDetails>(NS_RESCUE_SESSIONS, farmId, now).map(item => withMarks(item, now))
}

export function revokeKitzrettungLink(farmId: number, sessionId: string): boolean {
  return revokeStoredCapability(NS_RESCUE_SESSIONS, farmId, sessionId)
}

export interface KitzrettungAuditInput {
  fieldName: string
  searchCompletedAtIso: string
  mowStartsAtIso: string
  hoursAfterLocalSunrise: number
  ambientTempC: number
  parcelCoveragePct: number
  hotspotsDetected: number
  hotspotsPhysicallyCleared: number
  huntingTenantNotified: boolean
  mowingPatternInsideOut: boolean
  /** Scent-free handling (grass/gloves, never bare hands) confirmed for any handled fawn. */
  scentFreeHandlingConfirmed: boolean
  /** Required once a hotspot was found. */
  boxedFawnsCount?: number
  /** Both required once a fawn was boxed. */
  releasedFawnsCount?: number
  maxBasketDurationHours?: number
}

export interface KitzrettungAuditVerdict {
  standard: 'TierSchG-Kitzrettung-Proof-v1'
  mowingCleared: boolean
  reSearchRequired: boolean
  mowDelayHours: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

/**
 * Deterministic TierSchG §1 / §17 & BJagdG pre-mowing fawn rescue due-diligence
 * evaluator and SHA-256 compliance proof builder.
 */
export function evaluateKitzrettungCompliance(input: KitzrettungAuditInput): KitzrettungAuditVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Tierschutzgesetz (TierSchG) §1 & §17 (Duty of Care Before Mowing)',
    'Bundesjagdgesetz (BJagdG) §1 & §23 (Coordination with Hunting Tenant / Jagdpächter)',
    'Reg. (EU) 2019/947 UAS.OPEN.060(2)(g) (Pre-Dawn Thermal UAS Operations)',
  ]

  const searchMs = Date.parse(input.searchCompletedAtIso)
  const mowMs = Date.parse(input.mowStartsAtIso)
  const elapsedHours = (mowMs - searchMs) / 3_600_000
  const mowDelayHours = Number.isFinite(elapsedHours) ? roundUp(elapsedHours, 2) : Number.NaN

  let reSearchRequired = false
  if (!Number.isFinite(elapsedHours) || elapsedHours < 0) {
    reSearchRequired = true
    violations.push('Mowing start time must be after a valid thermal search completion timestamp.')
  }
  else if (elapsedHours > KITZRETTUNG_MAX_MOW_DELAY_HOURS) {
    reSearchRequired = true
    violations.push(`TierSchG §1 / §17: ${mowDelayHours} h elapsed between thermal search and mowing (> ${KITZRETTUNG_MAX_MOW_DELAY_HOURS} h maximum); fawns may re-enter the meadow, so a fresh thermal search is required before mowing.`)
  }

  if (input.parcelCoveragePct < 95) {
    reSearchRequired = true
    violations.push(`Thermal survey coverage (${input.parcelCoveragePct}%) is below the 95% completeness threshold required to evidence TierSchG due diligence.`)
  }

  if (input.hotspotsPhysicallyCleared < input.hotspotsDetected) {
    violations.push(`Unresolved thermal hotspots remain (${input.hotspotsDetected - input.hotspotsPhysicallyCleared} of ${input.hotspotsDetected} not physically verified/cleared): do not start mowing.`)
  }

  if (!input.huntingTenantNotified) {
    violations.push('BJagdG §1 / §23: coordinate search and wildlife handling with the responsible hunting tenant (Jagdpächter) before entering the meadow.')
  }

  if (input.hotspotsDetected > 0 && !input.scentFreeHandlingConfirmed) {
    violations.push('TierSchG §1: fawns must only be handled with grass/gloves (zero human scent) to prevent maternal rejection.')
  }

  if (!input.mowingPatternInsideOut) {
    warnings.push('Mow from the inside out (von innen nach außen) or in strips toward adjacent cover so remaining wildlife can escape safely.')
  }

  if (input.hoursAfterLocalSunrise > 2.5 || input.ambientTempC > 18) {
    warnings.push(`Thermal contrast degraded (${input.hoursAfterLocalSunrise} h after sunrise, ${input.ambientTempC} C ambient): solar-heated patches can mask fawns; consider lower flight altitude or denser verification.`)
  }

  if (input.hotspotsDetected > 0)
    requireFacts('hotspots were found', { boxedFawnsCount: input.boxedFawnsCount })
  const boxed = input.boxedFawnsCount ?? 0
  if (boxed > 0)
    requireFacts('fawns were boxed', { releasedFawnsCount: input.releasedFawnsCount, maxBasketDurationHours: input.maxBasketDurationHours })
  const released = input.releasedFawnsCount ?? 0
  if (boxed > 0 && released < boxed) {
    violations.push(`TierSchG §1 / §17: ${boxed - released} boxed fawn(s) have not been confirmed released after mowing; release immediately once the mower leaves the meadow.`)
  }
  if (boxed > 0 && (input.maxBasketDurationHours ?? 0) > KITZRETTUNG_MAX_BASKET_HOURS) {
    violations.push(`TierSchG §1 / §17: fawn basket shelter duration (${input.maxBasketDurationHours} h) exceeds the ${KITZRETTUNG_MAX_BASKET_HOURS} h maximum welfare limit.`)
  }

  const mowingCleared = violations.length === 0
  const core = {
    standard: 'TierSchG-Kitzrettung-Proof-v1' as const,
    fieldName: input.fieldName.trim().slice(0, 120),
    mowingCleared,
    reSearchRequired,
    mowDelayHours: Number.isFinite(mowDelayHours) ? mowDelayHours : -1,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
