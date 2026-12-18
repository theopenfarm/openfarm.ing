import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import process from 'node:process'

/**
 * Centralized HKDF key derivation and AES-256-GCM private-key-at-rest wrapping.
 *
 * Fails closed in production when `APP_KEY` is absent or shorter than 32 chars.
 * In non-production dev/test runs without `APP_KEY`, uses an ephemeral
 * per-process CSPRNG root key instead of any hardcoded static literal.
 */

const HKDF_SALT = Buffer.from('openfarm.ing:key-material:v1', 'utf8')
const SEALED_PEM_PREFIX = 'enc:v1:'
const IV_HEX_RE = /^[0-9a-f]{24}$/i
const TAG_HEX_RE = /^[0-9a-f]{32}$/i

let ephemeralDevRootKey: Buffer | null = null

export function isProductionEnv(): boolean {
  const nodeEnv = String(process.env.NODE_ENV ?? '').trim().toLowerCase()
  const appEnv = String(process.env.APP_ENV ?? '').trim().toLowerCase()
  return nodeEnv === 'production' || nodeEnv === 'prod' || appEnv === 'production' || appEnv === 'prod'
}

export function requireAppKeyMaterial(purpose: string, explicitSecret?: string | Buffer): Buffer {
  if (!purpose || !purpose.trim()) {
    throw new RangeError('HKDF key derivation purpose must be a non-empty string')
  }

  let rootBuf: Buffer
  if (explicitSecret !== undefined) {
    const raw = typeof explicitSecret === 'string' ? Buffer.from(explicitSecret, 'utf8') : explicitSecret
    if (!Buffer.isBuffer(raw) || raw.length === 0 || (typeof explicitSecret === 'string' && explicitSecret.trim().length === 0)) {
      throw new RangeError('Explicit secret material must not be empty')
    }
    rootBuf = raw
  }
  else {
    const envKey = String(process.env.APP_KEY ?? '').trim()
    if (envKey.length >= 32) {
      rootBuf = Buffer.from(envKey, 'utf8')
    }
    else if (isProductionEnv()) {
      throw new Error(`APP_KEY must be configured with at least 32 characters in production (purpose=${purpose}).`)
    }
    else if (envKey.length > 0) {
      rootBuf = Buffer.from(envKey, 'utf8')
    }
    else {
      if (!ephemeralDevRootKey) {
        ephemeralDevRootKey = randomBytes(32)
      }
      rootBuf = ephemeralDevRootKey
    }
  }

  return Buffer.from(hkdfSync('sha256', rootBuf, HKDF_SALT, Buffer.from(`openfarm.ing:${purpose}`, 'utf8'), 32))
}

export function sealPrivateKeyPem(namespace: string, farmId: number, privateKeyPem: string): string {
  const key = requireAppKeyMaterial(`pem-wrap:${namespace}:farm:${farmId}`)
  const iv = randomBytes(12)
  const aad = Buffer.from(JSON.stringify(['openfarm.ing:pem:v1', namespace, farmId]), 'utf8')
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    cipher.setAAD(aad)
    const ct = Buffer.concat([cipher.update(Buffer.from(privateKeyPem, 'utf8')), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${SEALED_PEM_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('base64')}`
  }
  finally {
    key.fill(0)
  }
}

export function openPrivateKeyPem(namespace: string, farmId: number, stored: string): string {
  if (!stored) {
    throw new Error('Stored private key is empty')
  }
  if (!stored.startsWith(SEALED_PEM_PREFIX)) {
    if (stored.includes('-----BEGIN ')) {
      return stored
    }
    throw new Error('Unsupported stored private key format')
  }
  const rest = stored.slice(SEALED_PEM_PREFIX.length)
  const parts = rest.split(':')
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted private key envelope')
  }
  const [ivHex, tagHex, ctB64] = parts as [string, string, string]
  if (!IV_HEX_RE.test(ivHex) || !TAG_HEX_RE.test(tagHex)) {
    throw new Error('Invalid IV or auth tag in encrypted private key envelope')
  }
  const key = requireAppKeyMaterial(`pem-wrap:${namespace}:farm:${farmId}`)
  const aad = Buffer.from(JSON.stringify(['openfarm.ing:pem:v1', namespace, farmId]), 'utf8')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'), { authTagLength: 16 })
    decipher.setAAD(aad)
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8')
  }
  finally {
    key.fill(0)
  }
}
