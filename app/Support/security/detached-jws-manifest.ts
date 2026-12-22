import { Buffer } from 'node:buffer'
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { opsKvGet, opsKvSetIfAbsent } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { openPrivateKeyPem, sealPrivateKeyPem } from './key-material'

/**
 * RFC 7797 Detached-Payload Ed25519 JWS Artifact Signer &
 * Content-Addressable SHA-256 Chunked Orthomosaic / ISOXML Manifest Verifier.
 */

export interface HoldingChunkEntry {
  index: number
  byteOffset: number
  byteLength: number
  sha256Hex: string
}

export interface HoldingChunkedManifest {
  version: '1.0'
  farmId: number
  filename: string
  totalBytes: number
  chunkSizeBytes: number
  chunkCount: number
  chunks: HoldingChunkEntry[]
  manifestDigestSha256: string
  detachedJws: string
  publicKeyPem: string
}

interface StoredJwsKeyPair {
  publicKeyPem: string
  privateKeyPem: string
  kid: string
}

const NS_JWS_KEY = 'holding_detached_jws_key'
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/
export const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024 // 8 MiB
export const MAX_CHUNK_SIZE_BYTES = 4 * 1024 * 1024 // 4 MiB

function toB64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromB64Url(input: string): Buffer | null {
  if (!BASE64URL_RE.test(input) || input.length % 4 === 1) return null
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4)
  const buf = Buffer.from(padded, 'base64')
  return toB64Url(buf) === input ? buf : null
}

function getOrCreateJwsKeyPair(farmId: number): StoredJwsKeyPair {
  const key = `farm:${farmId}`
  const existing = opsKvGet<StoredJwsKeyPair>(NS_JWS_KEY, key)
  if (existing?.publicKeyPem && existing?.privateKeyPem) {
    return {
      publicKeyPem: existing.publicKeyPem,
      privateKeyPem: openPrivateKeyPem(NS_JWS_KEY, farmId, existing.privateKeyPem),
      kid: existing.kid,
    }
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const kid = `of-farm-${farmId}-jws-1`
  const inserted = opsKvSetIfAbsent(NS_JWS_KEY, key, {
    publicKeyPem: pubPem,
    privateKeyPem: sealPrivateKeyPem(NS_JWS_KEY, farmId, privPem),
    kid,
  })
  if (!inserted) {
    const winner = opsKvGet<StoredJwsKeyPair>(NS_JWS_KEY, key)
    if (winner?.publicKeyPem && winner?.privateKeyPem) {
      return {
        publicKeyPem: winner.publicKeyPem,
        privateKeyPem: openPrivateKeyPem(NS_JWS_KEY, farmId, winner.privateKeyPem),
        kid: winner.kid,
      }
    }
  }
  return { publicKeyPem: pubPem, privateKeyPem: privPem, kid }
}

export function getHoldingDetachedJwsPublicKey(farmId: number): string | null {
  return opsKvGet<StoredJwsKeyPair>(NS_JWS_KEY, `farm:${farmId}`)?.publicKeyPem ?? null
}

export function signHoldingDetachedJws(
  farmId: number,
  payload: Uint8Array | Buffer | string,
  options?: { typ?: string, actor?: string, target?: string },
): { detachedJws: string, publicKeyPem: string, kid: string, payloadSha256: string } {
  const bytes = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload)
  if (bytes.length > MAX_ARTIFACT_BYTES) {
    throw new RangeError(`Detached JWS payload exceeds maximum ${MAX_ARTIFACT_BYTES} bytes`)
  }
  const kp = getOrCreateJwsKeyPair(farmId)
  const header = {
    alg: 'EdDSA',
    b64: false,
    crit: ['b64'],
    kid: kp.kid,
    typ: options?.typ ?? 'application/octet-stream',
    iat: Math.floor(Date.now() / 1000),
  }
  const encodedHeader = toB64Url(Buffer.from(JSON.stringify(header), 'utf8'))
  const signingInput = Buffer.concat([Buffer.from(`${encodedHeader}.`, 'ascii'), bytes])
  const sig = sign(null, signingInput, kp.privateKeyPem)
  const detachedJws = `${encodedHeader}..${toB64Url(sig)}`
  const payloadSha256 = createHash('sha256').update(bytes).digest('hex')

  recordHoldingAudit(farmId, {
    actor: options?.actor ?? 'holding-signer',
    action: 'security.detached_jws.sign',
    target: options?.target ?? 'artifact',
    outcome: 'allow',
    metadata: { kid: kp.kid, payloadBytes: bytes.length, sha256Prefix: payloadSha256.slice(0, 16) },
  })

  return { detachedJws, publicKeyPem: kp.publicKeyPem, kid: kp.kid, payloadSha256 }
}

export function verifyHoldingDetachedJws(
  detachedJws: string,
  payload: Uint8Array | Buffer | string,
  publicKeyPem: string,
): { valid: boolean, reason?: string } {
  if (typeof detachedJws !== 'string') {
    return { valid: false, reason: 'Invalid RFC 7797 detached JWS structure' }
  }
  const parts = detachedJws.split('.')
  if (parts.length !== 3 || parts[1] !== '') {
    return { valid: false, reason: 'Invalid RFC 7797 detached JWS structure' }
  }
  const [encodedHeader, , encodedSig] = parts
  if (!encodedHeader || !encodedSig) {
    return { valid: false, reason: 'Missing protected header or signature' }
  }
  const headerBytes = fromB64Url(encodedHeader)
  if (!headerBytes) {
    return { valid: false, reason: 'Invalid base64url JWS protected header' }
  }
  const sigBytes = fromB64Url(encodedSig)
  if (!sigBytes || sigBytes.length !== 64) {
    return { valid: false, reason: 'Invalid Ed25519 detached JWS signature encoding or length' }
  }
  try {
    const header = JSON.parse(headerBytes.toString('utf8')) as { alg?: string, b64?: boolean, crit?: unknown[] }
    if (
      !header
      || typeof header !== 'object'
      || header.alg !== 'EdDSA'
      || header.b64 !== false
      || !Array.isArray(header.crit)
      || header.crit.length === 0
      || !header.crit.includes('b64')
      || !header.crit.every(item => item === 'b64')
    ) {
      return { valid: false, reason: 'Unsupported detached JWS header parameters' }
    }
    const bytes = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload)
    const signingInput = Buffer.concat([Buffer.from(`${encodedHeader}.`, 'ascii'), bytes])
    const ok = verify(null, signingInput, publicKeyPem, sigBytes)
    return ok ? { valid: true } : { valid: false, reason: 'Detached JWS Ed25519 signature mismatch' }
  }
  catch {
    return { valid: false, reason: 'Malformed detached JWS input' }
  }
}

export function buildSignedChunkedArtifactManifest(input: {
  farmId: number
  filename: string
  data: Uint8Array | Buffer | string
  chunkSizeBytes?: number
  actor?: string
}): HoldingChunkedManifest {
  const rawChunk = input.chunkSizeBytes
  const safeChunkSize = typeof rawChunk === 'number' && Number.isFinite(rawChunk)
    ? Math.max(1024, Math.min(MAX_CHUNK_SIZE_BYTES, Math.floor(rawChunk)))
    : 262_144
  const buf = typeof input.data === 'string' ? Buffer.from(input.data, 'utf8') : Buffer.from(input.data)
  if (buf.length > MAX_ARTIFACT_BYTES) {
    throw new RangeError(`Artifact exceeds maximum ${MAX_ARTIFACT_BYTES} bytes`)
  }
  const cleanFilename = String(input.filename ?? 'artifact.bin').replace(/[\r\n\0]/g, '').slice(0, 255) || 'artifact.bin'
  const chunks: HoldingChunkEntry[] = []

  for (let offset = 0, index = 0; offset < buf.length; offset += safeChunkSize, index += 1) {
    const slice = buf.subarray(offset, Math.min(buf.length, offset + safeChunkSize))
    chunks.push({
      index,
      byteOffset: offset,
      byteLength: slice.length,
      sha256Hex: createHash('sha256').update(slice).digest('hex'),
    })
  }

  const manifestDigestSha256 = createHash('sha256')
    .update(JSON.stringify([
      'openfarm.ing:chunked:v1',
      input.farmId,
      cleanFilename,
      buf.length,
      safeChunkSize,
      chunks.map(c => [c.index, c.byteOffset, c.byteLength, c.sha256Hex]),
    ]), 'utf8')
    .digest('hex')

  const signed = signHoldingDetachedJws(input.farmId, manifestDigestSha256, {
    typ: 'application/vnd.openfarming.chunked-manifest+json',
    actor: input.actor,
    target: cleanFilename,
  })

  return {
    version: '1.0',
    farmId: input.farmId,
    filename: cleanFilename,
    totalBytes: buf.length,
    chunkSizeBytes: safeChunkSize,
    chunkCount: chunks.length,
    chunks,
    manifestDigestSha256,
    detachedJws: signed.detachedJws,
    publicKeyPem: signed.publicKeyPem,
  }
}
