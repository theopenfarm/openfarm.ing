import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { requireAppKeyMaterial } from '../security/key-material'
import { canonicalJson } from '../security/privacy'
import { opsKvGet, opsKvSet } from '../sqlite-kv'

/**
 * Kitzrettung (pre-mowing thermal fawn rescue) live ground-crew pin sharing.
 *
 * Generates expiring, HMAC-SHA256 signed read-only capability URLs
 * (`/rescue/<token>`) so local Jäger and wildlife volunteers can open thermal
 * fawn coordinates on their phones and tap "Fawn rescued / clear" without ever
 * receiving full farm account access.
 */

export interface FawnPin {
  id: string
  label: string
  lat: number
  lon: number
  confidence: number
  thermalDeltaC: number
  rescued: boolean
  rescuedAt?: string
  rescuedBy?: string
}

export interface KitzrettungSessionClaims {
  v: 1
  scope: 'kitzrettung:rescue'
  farmId: number
  fieldId: number
  fieldName: string
  mowStartsAt: string
  issuedAt: number
  expiresAt: number
  pins: FawnPin[]
}

const NS_KITZRETTUNG = 'wildlife:kitzrettung'
const SAFE_PIN_ID_RE = /^[a-zA-Z0-9._-]{1,32}$/
const FORBIDDEN_PIN_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function isValidPinId(id: string): boolean {
  return SAFE_PIN_ID_RE.test(id) && !FORBIDDEN_PIN_IDS.has(id)
}

function pinConfirmationKey(sig: string, pinId: string): string {
  return `${sig}:pin:${pinId}`
}

function loadConfirmationForPin(
  sig: string,
  pinId: string,
  legacyMap: Record<string, { rescuedAt: string, rescuedBy: string }> | null,
): { rescuedAt: string, rescuedBy: string } | undefined {
  const perPin = opsKvGet<{ rescuedAt: string, rescuedBy: string }>(NS_KITZRETTUNG, pinConfirmationKey(sig, pinId))
  if (perPin)
    return perPin
  if (legacyMap && Object.prototype.hasOwnProperty.call(legacyMap, pinId))
    return legacyMap[pinId]
  return undefined
}

function capabilitySecret(): string {
  return requireAppKeyMaterial('openfarming:kitzrettung:v1').toString('hex')
}

export function createKitzrettungLink(input: {
  baseUrl: string
  farmId: number
  fieldId: number
  fieldName: string
  mowStartsAt: string
  pins: Array<Omit<FawnPin, 'rescued'>>
  ttlSeconds?: number
  now?: Date
  secret?: string
}): { url: string, token: string, expiresAt: string } {
  const now = input.now ?? new Date()
  const nowSec = Math.floor(now.getTime() / 1000)
  const rawTtl = input.ttlSeconds
  const ttl = typeof rawTtl === 'number' && Number.isFinite(rawTtl)
    ? Math.max(300, Math.min(24 * 3600, Math.floor(rawTtl)))
    : 8 * 3600
  if (input.pins.length > 50) {
    throw new RangeError('Kitzrettung rescue link supports at most 50 fawn pins per session.')
  }
  const seenIds = new Set<string>()
  const validatedPins: FawnPin[] = input.pins.map((p, idx) => {
    const cleanId = String(p.id ?? `fawn-${idx + 1}`).trim()
    if (!isValidPinId(cleanId)) {
      throw new RangeError(`Invalid fawn pin ID "${cleanId}".`)
    }
    if (seenIds.has(cleanId)) {
      throw new RangeError(`Duplicate fawn pin ID "${cleanId}".`)
    }
    if (!Number.isFinite(p.lat) || p.lat < -90 || p.lat > 90 || !Number.isFinite(p.lon) || p.lon < -180 || p.lon > 180) {
      throw new RangeError(`Invalid WGS-84 coordinates for fawn pin "${cleanId}".`)
    }
    seenIds.add(cleanId)
    return {
      ...p,
      id: cleanId,
      label: String(p.label ?? `Thermal fawn #${idx + 1}`).slice(0, 80),
      confidence: Number.isFinite(p.confidence) ? Math.max(0, Math.min(1, p.confidence)) : 0.9,
      thermalDeltaC: Number.isFinite(p.thermalDeltaC) ? p.thermalDeltaC : 10,
      rescued: false,
    }
  })

  const claims: KitzrettungSessionClaims = {
    v: 1,
    scope: 'kitzrettung:rescue',
    farmId: input.farmId,
    fieldId: input.fieldId,
    fieldName: input.fieldName.slice(0, 120),
    mowStartsAt: input.mowStartsAt,
    issuedAt: nowSec,
    expiresAt: nowSec + ttl,
    pins: validatedPins,
  }

  const encoded = Buffer.from(canonicalJson(claims), 'utf8').toString('base64url')
  const sig = createHmac('sha256', input.secret ?? capabilitySecret()).update(encoded, 'utf8').digest('base64url')
  const token = `${encoded}.${sig}`
  const origin = input.baseUrl.replace(/\/$/, '')
  return {
    url: `${origin}/rescue/${token}`,
    token,
    expiresAt: new Date(claims.expiresAt * 1000).toISOString(),
  }
}

export function verifyKitzrettungToken(
  token: string,
  options: { secret?: string, now?: Date } = {},
): { valid: boolean, reason?: string, session?: KitzrettungSessionClaims } {
  const dot = token.indexOf('.')
  if (!token || dot <= 0 || dot !== token.lastIndexOf('.'))
    return { valid: false, reason: 'Invalid rescue link format.' }

  const encoded = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = createHmac('sha256', options.secret ?? capabilitySecret()).update(encoded, 'utf8').digest('base64url')
  const a = Buffer.from(sig, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { valid: false, reason: 'Rescue link signature invalid.' }

  let parsed: KitzrettungSessionClaims
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as KitzrettungSessionClaims
  }
  catch {
    return { valid: false, reason: 'Corrupted rescue link payload.' }
  }

  if (!parsed || parsed.v !== 1 || parsed.scope !== 'kitzrettung:rescue')
    return { valid: false, reason: 'Unexpected rescue token scope.' }

  const nowSec = Math.floor((options.now ?? new Date()).getTime() / 1000)
  if (nowSec > parsed.expiresAt)
    return { valid: false, reason: 'Rescue link has expired after the mowing window.' }

  const legacyRaw = opsKvGet<Record<string, { rescuedAt: string, rescuedBy: string }>>(NS_KITZRETTUNG, sig)
  const legacyMap = legacyRaw && typeof legacyRaw === 'object' ? Object.assign(Object.create(null), legacyRaw) : null
  const pins = parsed.pins.map((pin) => {
    if (!isValidPinId(pin.id))
      return pin
    const mark = loadConfirmationForPin(sig, pin.id, legacyMap)
    return mark ? { ...pin, rescued: true, rescuedAt: mark.rescuedAt, rescuedBy: mark.rescuedBy } : pin
  })

  return { valid: true, session: { ...parsed, pins } }
}

export function confirmFawnRescued(
  token: string,
  pinId: string,
  volunteerName: string,
  options: { secret?: string, now?: Date } = {},
): { ok: boolean, reason?: string, session?: KitzrettungSessionClaims } {
  if (!isValidPinId(pinId))
    return { ok: false, reason: 'Invalid pin ID.' }
  const check = verifyKitzrettungToken(token, options)
  if (!check.valid || !check.session)
    return { ok: false, reason: check.reason }

  if (!check.session.pins.some(p => p.id === pinId))
    return { ok: false, reason: 'Pin ID not found in this rescue session.' }

  const sig = token.slice(token.indexOf('.') + 1)
  const ttlSec = Math.max(300, check.session.expiresAt - Math.floor((options.now ?? new Date()).getTime() / 1000) + 3600)
  // Store per-pin confirmation key atomically so concurrent volunteer confirmations never overwrite each other.
  opsKvSet(NS_KITZRETTUNG, pinConfirmationKey(sig, pinId), {
    rescuedAt: (options.now ?? new Date()).toISOString(),
    rescuedBy: volunteerName.trim().slice(0, 80) || 'Field volunteer',
  }, ttlSec)

  const refreshed = verifyKitzrettungToken(token, options)
  return { ok: true, session: refreshed.session }
}
