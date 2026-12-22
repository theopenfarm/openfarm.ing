import { Buffer } from 'node:buffer'
import { createHash, createPublicKey, timingSafeEqual, verify } from 'node:crypto'
import { opsKvSetIfAbsent } from '../sqlite-kv'

/**
 * RFC 9449 DPoP Sender-Constrained Token Verifier & Compact Island-Mode
 * Bloom Revocation Snapshot Builder.
 */

const NS_DPOP_JTI = 'holding_dpop_jti'
const PRIVATE_JWK_KEYS = ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'] as const

function safeEqualUtf8(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

function normalizeHtu(rawUrl: string): string {
  const u = new URL(rawUrl)
  u.search = ''
  u.hash = ''
  return u.toString()
}

export function verifyHoldingDpopProof(input: {
  proofJwt: string
  expectedHtm: string
  expectedHtu: string
  accessToken?: string
  expectedJkt?: string
  farmId?: number
  nowSec?: number
}): { valid: boolean, jkt?: string, jti?: string, boundTo?: Array<'access_token' | 'key'>, reason?: string } {
  const parts = input.proofJwt.trim().split('.')
  if (parts.length !== 3) return { valid: false, reason: 'malformed_dpop_jwt' }
  const [hB64, pB64, sB64] = parts

  let header: { typ?: string, alg?: string, jwk?: { kty: string, crv: string, x: string, d?: unknown } }
  let payload: { jti?: string, htm?: string, htu?: string, iat?: number, ath?: string }
  try {
    header = JSON.parse(Buffer.from(hB64!, 'base64url').toString('utf8'))
    payload = JSON.parse(Buffer.from(pB64!, 'base64url').toString('utf8'))
  }
  catch {
    return { valid: false, reason: 'malformed_dpop_json' }
  }

  if (
    !header
    || typeof header !== 'object'
    || Array.isArray(header)
    || !payload
    || typeof payload !== 'object'
    || Array.isArray(payload)
    || header.typ !== 'dpop+jwt'
    || header.alg !== 'EdDSA'
    || !header.jwk
    || typeof header.jwk !== 'object'
    || header.jwk.kty !== 'OKP'
    || header.jwk.crv !== 'Ed25519'
    || typeof header.jwk.x !== 'string'
    || !header.jwk.x
  ) {
    return { valid: false, reason: 'invalid_dpop_header' }
  }
  const jwkRecord = header.jwk as Record<string, unknown>
  if (PRIVATE_JWK_KEYS.some(key => key in jwkRecord && jwkRecord[key] !== undefined)) {
    return { valid: false, reason: 'private_key_in_jwk' }
  }
  // Enforce canonical unpadded base64url encoding of the 32-byte Ed25519 public key coordinate
  const xBuf = Buffer.from(header.jwk.x, 'base64url')
  if (xBuf.length !== 32 || xBuf.toString('base64url') !== header.jwk.x) {
    return { valid: false, reason: 'non_canonical_jwk_x' }
  }

  let sigOk = false
  try {
    const sigBuf = Buffer.from(sB64!, 'base64url')
    if (sigBuf.length !== 64 || sigBuf.toString('base64url') !== sB64) {
      return { valid: false, reason: 'invalid_dpop_signature_encoding' }
    }
    const pubKey = createPublicKey({ key: { kty: header.jwk.kty, crv: header.jwk.crv, x: header.jwk.x } as unknown as JsonWebKey, format: 'jwk' })
    sigOk = verify(null, Buffer.from(`${hB64}.${pB64}`, 'utf8'), pubKey, sigBuf)
  }
  catch {
    sigOk = false
  }
  if (!sigOk) return { valid: false, reason: 'invalid_dpop_signature' }

  const jkt = createHash('sha256')
    .update(JSON.stringify({ crv: header.jwk.crv, kty: header.jwk.kty, x: header.jwk.x }), 'utf8')
    .digest('base64url')

  if (input.expectedJkt && !safeEqualUtf8(jkt, input.expectedJkt)) return { valid: false, jkt, reason: 'jkt_mismatch' }
  if ((payload.htm ?? '').toUpperCase() !== input.expectedHtm.toUpperCase()) return { valid: false, jkt, reason: 'htm_mismatch' }
  try {
    if (normalizeHtu(payload.htu ?? '') !== normalizeHtu(input.expectedHtu)) return { valid: false, jkt, reason: 'htu_mismatch' }
  }
  catch {
    return { valid: false, jkt, reason: 'invalid_htu' }
  }

  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000)
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || Math.abs(nowSec - payload.iat) > 120) {
    return { valid: false, jkt, reason: 'iat_out_of_window' }
  }
  if (input.accessToken) {
    const expectedAth = createHash('sha256').update(input.accessToken, 'utf8').digest('base64url')
    if (typeof payload.ath !== 'string' || !safeEqualUtf8(payload.ath, expectedAth)) return { valid: false, jkt, reason: 'ath_mismatch' }
  }
  if (typeof payload.jti !== 'string' || payload.jti.trim().length < 4 || payload.jti.trim().length > 256) {
    return { valid: false, jkt, reason: 'invalid_jti' }
  }

  const jtiKey = `${input.farmId ?? 'global'}:${jkt}:${payload.jti.trim()}`
  if (!opsKvSetIfAbsent(NS_DPOP_JTI, jtiKey, nowSec, 300, nowSec * 1000)) {
    return { valid: false, jkt, jti: payload.jti, reason: 'dpop_jti_replay' }
  }
  // A proof is only as strong as what it was compared with, so the answer says what that was.
  const boundTo: Array<'access_token' | 'key'> = []
  if (input.accessToken) boundTo.push('access_token')
  if (input.expectedJkt) boundTo.push('key')
  return { valid: true, jkt, jti: payload.jti, boundTo }
}

const MIN_BLOOM_BITS = 64
const MAX_BLOOM_BITS = 1_048_576
const MAX_BLOOM_HASHES = 16

function sanitizeBloomParams(bitCount: number, hashCount: number): { bitCount: number, hashCount: number } {
  if (!Number.isFinite(bitCount) || !Number.isFinite(hashCount))
    throw new RangeError('Bloom filter bitCount and hashCount must be finite numbers')
  const safeBits = Math.max(MIN_BLOOM_BITS, Math.min(MAX_BLOOM_BITS, Math.ceil(bitCount / 8) * 8))
  const safeHashes = Math.max(1, Math.min(MAX_BLOOM_HASHES, Math.floor(hashCount)))
  return { bitCount: safeBits, hashCount: safeHashes }
}

function bloomIndices(item: string, bitCount: number, hashCount: number): number[] {
  const digest = createHash('sha256').update(item.trim(), 'utf8').digest()
  const h1 = digest.readUInt32BE(0)
  const h2 = digest.readUInt32BE(4) || 0x9e3779b9
  const out: number[] = []
  for (let i = 0; i < hashCount; i++) out.push(((h1 + Math.imul(i, h2)) >>> 0) % bitCount)
  return out
}

export function buildIslandBloomRevocationSnapshot(revokedIds: readonly string[], bitCount = 2048, hashCount = 4): {
  bitCount: number
  hashCount: number
  revokedCount: number
  bytes: number
  filterBase64: string
} {
  const params = sanitizeBloomParams(bitCount, hashCount)
  const bits = new Uint8Array(params.bitCount / 8)
  for (const id of revokedIds) {
    for (const idx of bloomIndices(id, params.bitCount, params.hashCount)) {
      bits[idx >> 3]! |= 1 << (idx & 7)
    }
  }
  return {
    bitCount: params.bitCount,
    hashCount: params.hashCount,
    revokedCount: revokedIds.length,
    bytes: bits.length,
    filterBase64: Buffer.from(bits).toString('base64'),
  }
}

export function checkIslandBloomRevoked(candidate: string, filterBase64: string, bitCount = 2048, hashCount = 4): boolean {
  const params = sanitizeBloomParams(bitCount, hashCount)
  const expectedBytes = params.bitCount / 8
  const bits = Buffer.from(filterBase64, 'base64')
  // Fail closed on truncated, oversized, or non-canonical revocation filter (treat as revoked).
  if (bits.length !== expectedBytes || bits.toString('base64') !== filterBase64.trim())
    return true
  for (const idx of bloomIndices(candidate, params.bitCount, params.hashCount)) {
    if (((bits[idx >> 3] ?? 0) & (1 << (idx & 7))) === 0) return false
  }
  return true
}
