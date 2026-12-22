import { Buffer } from 'node:buffer'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { requireAppKeyMaterial } from './key-material'

/**
 * Offline-Attenuable Holding Capability Macaroons (HMAC-Chained Caveats).
 *
 * Allows a holding owner to mint a capability token for a contractor, vet, or
 * cooperative agronomy advisor. Any bearer may append stricter caveats offline
 * (e.g. `parcel=North`, `action=read`, `expires_before=2026-12-31T00:00:00Z`)
 * without contacting the server; removing or widening any caveat breaks the
 * chained HMAC signature.
 */

export interface HoldingMacaroon {
  location: string
  identifier: string
  farmId: number
  caveats: string[]
  signatureHex: string
}

export interface MacaroonVerificationContext {
  farmId?: number
  parcel?: string
  action?: string
  nowMs?: number
  requireExpiry?: boolean
}

export interface MacaroonVerificationResult {
  valid: boolean
  reason?: string
  failedCaveat?: string
  caveatCount: number
}

const MAX_MACAROON_CAVEATS = 32
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const NS_MACAROON_REVOKED = 'holding_macaroon_revoked'
const DEFAULT_MACAROON_TTL_MS = 24 * 60 * 60 * 1000

function hmacHex(keyHexOrRaw: Buffer | string, payload: string): string {
  const key = typeof keyHexOrRaw === 'string' ? Buffer.from(keyHexOrRaw, 'hex') : keyHexOrRaw
  return createHmac('sha256', key).update(payload, 'utf8').digest('hex')
}

function canonicalRootPreimage(location: string, identifier: string): string {
  return JSON.stringify(['openfarm.ing:macaroon:v1', location, identifier])
}

export function resolveHoldingMacaroonRootKey(farmId: number, explicitSecret?: string): Buffer {
  return requireAppKeyMaterial(`macaroon:farm:${farmId}`, explicitSecret)
}

export function revokeHoldingMacaroon(farmId: number, identifier: string, actor = 'holding-admin'): void {
  const cleanId = String(identifier ?? '').trim()
  if (!cleanId) return
  opsKvSet(NS_MACAROON_REVOKED, `farm:${farmId}:${cleanId}`, { revokedAt: new Date().toISOString(), actor }, 90 * 86_400)
  recordHoldingAudit(farmId, {
    actor,
    action: 'security.macaroon.revoke',
    target: cleanId,
    outcome: 'allow',
  })
}

export function isHoldingMacaroonRevoked(farmId: number, identifier: string): boolean {
  return opsKvGet<unknown>(NS_MACAROON_REVOKED, `farm:${farmId}:${identifier}`) !== null
}

export function mintHoldingMacaroon(input: {
  farmId: number
  subject: string
  caveats?: string[]
  actor?: string
  rootKey?: Buffer
  expiresInMs?: number
}): HoldingMacaroon {
  const derivedRoot = !input.rootKey
  const rootKey = input.rootKey ?? resolveHoldingMacaroonRootKey(input.farmId)
  const location = 'openfarm.ing'
  const cleanSubject = input.subject.replace(/[^a-z0-9_-]/gi, '').slice(0, 32)
  if (!cleanSubject)
    throw new RangeError('A macaroon subject needs at least one letter or digit')
  const identifier = `ofm_${input.farmId}_${cleanSubject}_${randomBytes(6).toString('hex')}`
  let sig: string
  const caveats: string[] = [`farm=${input.farmId}`]
  try {
    sig = hmacHex(rootKey, canonicalRootPreimage(location, identifier))
    sig = hmacHex(sig, caveats[0]!)
  }
  finally {
    if (derivedRoot)
      rootKey.fill(0)
  }

  const rawCaveats = Array.isArray(input.caveats) ? input.caveats : []
  const nowMs = Date.now()
  const maxExpiryMs = nowMs + 30 * 86_400_000
  let hasExpiry = false
  for (const rawCaveat of rawCaveats) {
    if (typeof rawCaveat !== 'string') continue
    let cleaned = rawCaveat.trim()
    if (!cleaned) continue
    if (cleaned.startsWith('expires_before=')) {
      const parsedMs = Date.parse(cleaned.slice('expires_before='.length).trim())
      if (!Number.isFinite(parsedMs))
        throw new RangeError('expires_before must be an ISO 8601 date or date-time')
      // Cap caller-supplied expires_before strictly below the 90-day revocation TTL so revoked macaroons can never resurrect.
      cleaned = `expires_before=${new Date(Math.min(parsedMs, maxExpiryMs)).toISOString()}`
      hasExpiry = true
    }
    if (caveats.length >= MAX_MACAROON_CAVEATS) {
      throw new RangeError(`Macaroon cannot exceed ${MAX_MACAROON_CAVEATS} caveats`)
    }
    caveats.push(cleaned)
    sig = hmacHex(sig, cleaned)
  }

  if (!hasExpiry) {
    const ttlMs = input.expiresInMs !== undefined && Number.isFinite(input.expiresInMs) && input.expiresInMs > 0
      ? Math.min(30 * 86_400_000, Math.floor(input.expiresInMs))
      : DEFAULT_MACAROON_TTL_MS
    const expiryCaveat = `expires_before=${new Date(nowMs + ttlMs).toISOString()}`
    caveats.push(expiryCaveat)
    sig = hmacHex(sig, expiryCaveat)
  }

  recordHoldingAudit(input.farmId, {
    actor: input.actor ?? 'holding-admin',
    action: 'security.macaroon.mint',
    target: identifier,
    outcome: 'allow',
    metadata: { subject: cleanSubject, caveatCount: caveats.length },
  })

  return {
    location,
    identifier,
    farmId: input.farmId,
    caveats,
    signatureHex: sig,
  }
}

export function attenuateHoldingMacaroon(token: HoldingMacaroon, caveat: string): HoldingMacaroon {
  if (
    !token
    || typeof token !== 'object'
    || typeof token.location !== 'string'
    || typeof token.identifier !== 'string'
    || !Number.isSafeInteger(token.farmId)
    || !Array.isArray(token.caveats)
    || typeof token.signatureHex !== 'string'
    || !SHA256_HEX_RE.test(token.signatureHex)
  ) {
    throw new RangeError('Macaroon token is malformed or missing valid 64-hex signature')
  }
  if (token.caveats.length >= MAX_MACAROON_CAVEATS) {
    throw new RangeError(`Macaroon cannot exceed ${MAX_MACAROON_CAVEATS} caveats`)
  }
  const cleaned = typeof caveat === 'string' ? caveat.trim() : ''
  if (!cleaned) {
    throw new Error('Macaroon caveat must be a non-empty string')
  }
  const nextSig = hmacHex(token.signatureHex, cleaned)
  return {
    location: token.location,
    identifier: token.identifier,
    farmId: token.farmId,
    caveats: [...token.caveats, cleaned],
    signatureHex: nextSig,
  }
}

function evaluateStandardCaveat(caveat: string, ctx: MacaroonVerificationContext): { ok: boolean, reason?: string } {
  const eq = caveat.indexOf('=')
  if (eq <= 0) return { ok: false, reason: 'Malformed caveat syntax (expected key=value)' }
  const key = caveat.slice(0, eq).trim()
  const val = caveat.slice(eq + 1).trim()

  if (key === 'farm') {
    const expected = Number(val)
    if (!Number.isSafeInteger(expected) || expected <= 0) {
      return { ok: false, reason: 'Invalid farm caveat value' }
    }
    if (ctx.farmId === undefined || expected !== ctx.farmId) {
      return { ok: false, reason: `Farm scope mismatch (token restricted to farm ${expected})` }
    }
    return { ok: true }
  }

  if (key === 'parcel') {
    if (!ctx.parcel || ctx.parcel !== val) {
      return { ok: false, reason: `Parcel caveat requires parcel=${val}` }
    }
    return { ok: true }
  }

  if (key === 'action') {
    const allowed = val.split(',').map(v => v.trim()).filter(Boolean)
    if (!ctx.action || !allowed.includes(ctx.action)) {
      return { ok: false, reason: `Action caveat restricts token to [${allowed.join(', ')}]` }
    }
    return { ok: true }
  }

  if (key === 'expires_before') {
    const deadlineMs = Date.parse(val)
    const nowMs = ctx.nowMs ?? Date.now()
    if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs) || nowMs >= deadlineMs) {
      return { ok: false, reason: `Token expired at ${val}` }
    }
    return { ok: true }
  }

  // Unknown caveats fail closed by design.
  return { ok: false, reason: `Unrecognized caveat key "${key}" rejected fail-closed` }
}

export function verifyHoldingMacaroon(
  token: HoldingMacaroon,
  ctx: MacaroonVerificationContext = {},
  rootKeyOverride?: Buffer,
): MacaroonVerificationResult {
  if (
    !token
    || typeof token !== 'object'
    || typeof token.location !== 'string'
    || typeof token.identifier !== 'string'
    || !Number.isSafeInteger(token.farmId)
    || token.farmId <= 0
    || !Array.isArray(token.caveats)
    || token.caveats.length > MAX_MACAROON_CAVEATS
    || typeof token.signatureHex !== 'string'
    || !SHA256_HEX_RE.test(token.signatureHex)
  ) {
    return {
      valid: false,
      reason: 'Malformed macaroon token structure or signature hex',
      caveatCount: Array.isArray(token?.caveats) ? token.caveats.length : 0,
    }
  }

  if (token.location !== 'openfarm.ing') {
    return {
      valid: false,
      reason: 'Macaroon location mismatch (expected openfarm.ing)',
      caveatCount: token.caveats.length,
    }
  }

  if (ctx.farmId !== undefined && token.farmId !== ctx.farmId) {
    return {
      valid: false,
      reason: `Token farmId ${token.farmId} does not match expected holding ${ctx.farmId}`,
      caveatCount: token.caveats.length,
    }
  }

  if (isHoldingMacaroonRevoked(token.farmId, token.identifier)) {
    return {
      valid: false,
      reason: 'Macaroon capability token has been revoked',
      caveatCount: token.caveats.length,
    }
  }

  const derivedRoot = !rootKeyOverride
  const rootKey = rootKeyOverride ?? resolveHoldingMacaroonRootKey(token.farmId)
  let expectedSig: string
  try {
    expectedSig = hmacHex(rootKey, canonicalRootPreimage(token.location, token.identifier))
  }
  finally {
    if (derivedRoot)
      rootKey.fill(0)
  }
  let hasFarmCaveat = false
  let hasExpiryCaveat = false

  for (const caveat of token.caveats) {
    if (typeof caveat !== 'string' || !caveat.trim()) {
      return {
        valid: false,
        reason: 'Macaroon contains empty or non-string caveat',
        caveatCount: token.caveats.length,
      }
    }
    if (caveat.startsWith('farm=')) hasFarmCaveat = true
    if (caveat.startsWith('expires_before=')) hasExpiryCaveat = true
    expectedSig = hmacHex(expectedSig, caveat)
  }

  const provided = Buffer.from(token.signatureHex, 'hex')
  const expected = Buffer.from(expectedSig, 'hex')
  if (provided.length !== 32 || expected.length !== 32 || !timingSafeEqual(provided, expected)) {
    return {
      valid: false,
      reason: 'Macaroon HMAC signature mismatch (tampered or stripped caveat)',
      caveatCount: token.caveats.length,
    }
  }

  if (!hasFarmCaveat) {
    return {
      valid: false,
      reason: 'Macaroon is missing mandatory farm= scope caveat',
      caveatCount: token.caveats.length,
    }
  }

  if (ctx.requireExpiry !== false && !hasExpiryCaveat) {
    return {
      valid: false,
      reason: 'Macaroon is missing mandatory expires_before= caveat',
      caveatCount: token.caveats.length,
    }
  }

  const effectiveCtx: MacaroonVerificationContext = { ...ctx, farmId: ctx.farmId ?? token.farmId }
  for (const caveat of token.caveats) {
    const check = evaluateStandardCaveat(caveat, effectiveCtx)
    if (!check.ok) {
      return {
        valid: false,
        reason: check.reason,
        failedCaveat: caveat,
        caveatCount: token.caveats.length,
      }
    }
  }

  return {
    valid: true,
    caveatCount: token.caveats.length,
  }
}
