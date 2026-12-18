import { Buffer } from 'node:buffer'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { recordHoldingAudit } from './holding-audit'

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
}

export interface MacaroonVerificationResult {
  valid: boolean
  reason?: string
  failedCaveat?: string
  caveatCount: number
}

function deriveKey(seed: string): Buffer {
  return createHash('sha256').update(`openfarm.ing:macaroon:${seed}`, 'utf8').digest()
}

function hmacHex(keyHexOrRaw: Buffer | string, payload: string): string {
  const key = typeof keyHexOrRaw === 'string' ? Buffer.from(keyHexOrRaw, 'hex') : keyHexOrRaw
  return createHmac('sha256', key).update(payload, 'utf8').digest('hex')
}

export function resolveHoldingMacaroonRootKey(farmId: number, explicitSecret?: string): Buffer {
  const secret = explicitSecret || process.env.APP_KEY || 'openfarming-dev-macaroon-root-key'
  return deriveKey(`${secret}:farm:${farmId}`)
}

export function mintHoldingMacaroon(input: {
  farmId: number
  subject: string
  caveats?: string[]
  actor?: string
  rootKey?: Buffer
}): HoldingMacaroon {
  const rootKey = input.rootKey ?? resolveHoldingMacaroonRootKey(input.farmId)
  const identifier = `ofm_${input.farmId}_${input.subject.replace(/[^a-z0-9_-]/gi, '').slice(0, 32)}_${randomBytes(6).toString('hex')}`
  let sig = hmacHex(rootKey, identifier)
  const caveats: string[] = [`farm=${input.farmId}`]
  sig = hmacHex(sig, caveats[0]!)

  for (const rawCaveat of input.caveats ?? []) {
    const cleaned = rawCaveat.trim()
    if (!cleaned) continue
    caveats.push(cleaned)
    sig = hmacHex(sig, cleaned)
  }

  recordHoldingAudit(input.farmId, {
    actor: input.actor ?? 'holding-admin',
    action: 'security.macaroon.mint',
    target: identifier,
    outcome: 'allow',
    metadata: { subject: input.subject, caveatCount: caveats.length },
  })

  return {
    location: 'openfarm.ing',
    identifier,
    farmId: input.farmId,
    caveats,
    signatureHex: sig,
  }
}

export function attenuateHoldingMacaroon(token: HoldingMacaroon, caveat: string): HoldingMacaroon {
  const cleaned = caveat.trim()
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
    if (ctx.farmId !== undefined && expected !== ctx.farmId) {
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
    if (!Number.isFinite(deadlineMs) || nowMs >= deadlineMs) {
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
  const rootKey = rootKeyOverride ?? resolveHoldingMacaroonRootKey(token.farmId)
  let expectedSig = hmacHex(rootKey, token.identifier)
  for (const caveat of token.caveats) {
    expectedSig = hmacHex(expectedSig, caveat)
  }

  const provided = Buffer.from(token.signatureHex, 'hex')
  const expected = Buffer.from(expectedSig, 'hex')
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return {
      valid: false,
      reason: 'Macaroon HMAC signature mismatch (tampered or stripped caveat)',
      caveatCount: token.caveats.length,
    }
  }

  for (const caveat of token.caveats) {
    const check = evaluateStandardCaveat(caveat, ctx)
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
