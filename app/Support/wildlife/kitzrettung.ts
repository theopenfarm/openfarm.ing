import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '@stacksjs/env'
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

function loadConfirmations(sig: string): Record<string, { rescuedAt: string, rescuedBy: string }> {
  return opsKvGet<Record<string, { rescuedAt: string, rescuedBy: string }>>(NS_KITZRETTUNG, sig) ?? {}
}

function capabilitySecret(): string {
  const configured = String(env.APP_KEY ?? process.env.APP_KEY ?? '').trim()
  const isProd = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
  if (configured.length < 16) {
    if (isProd)
      throw new Error('APP_KEY (>= 16 chars) is required in production to sign Kitzrettung capability links.')
    return createHmac('sha256', 'openfarming-dev-kitzrettung-secret-key').update('kitzrettung:v1').digest('hex')
  }
  return createHmac('sha256', configured).update('openfarming:kitzrettung:v1').digest('hex')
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
  const claims: KitzrettungSessionClaims = {
    v: 1,
    scope: 'kitzrettung:rescue',
    farmId: input.farmId,
    fieldId: input.fieldId,
    fieldName: input.fieldName.slice(0, 120),
    mowStartsAt: input.mowStartsAt,
    issuedAt: nowSec,
    expiresAt: nowSec + ttl,
    pins: input.pins.slice(0, 50).map(p => ({ ...p, rescued: false })),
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

  const confirmed = loadConfirmations(sig)
  const pins = parsed.pins.map((pin) => {
    const mark = Object.prototype.hasOwnProperty.call(confirmed, pin.id) ? confirmed[pin.id] : undefined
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
  const check = verifyKitzrettungToken(token, options)
  if (!check.valid || !check.session)
    return { ok: false, reason: check.reason }

  if (!check.session.pins.some(p => p.id === pinId))
    return { ok: false, reason: 'Pin ID not found in this rescue session.' }

  const sig = token.slice(token.indexOf('.') + 1)
  const confirmed = loadConfirmations(sig)
  confirmed[pinId] = {
    rescuedAt: (options.now ?? new Date()).toISOString(),
    rescuedBy: volunteerName.trim().slice(0, 80) || 'Field volunteer',
  }
  const ttlSec = Math.max(300, check.session.expiresAt - Math.floor((options.now ?? new Date()).getTime() / 1000) + 3600)
  opsKvSet(NS_KITZRETTUNG, sig, confirmed, ttlSec)

  const refreshed = verifyKitzrettungToken(token, options)
  return { ok: true, session: refreshed.session }
}
