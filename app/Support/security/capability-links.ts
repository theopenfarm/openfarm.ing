import { Buffer } from 'node:buffer'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { opsKvDelete, opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Links that let someone without an account see a holding's data for a few
 * hours: a fire brigade pass, a fawn rescue session.
 *
 * The link carries no data, only `<farmId>.<id>.<secret>`. What it shows is
 * stored under `<farmId>:<id>`, so the owner can revoke it and erasing the
 * holding removes it, and only a hash of the secret is kept.
 */
export interface StoredCapability<T> {
  farmId: number
  id: string
  payload: T
  createdAt: string
  expiresAt: string
}

interface CapabilityRow<T> {
  secretHash: string
  payload: T
  createdAt: string
  expiresAt: string
}

const ID_RE = /^[0-9a-f]{12}$/
const SECRET_RE = /^[\w-]{43}$/

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex')
}

/** Store `payload` for `ttlSeconds` and answer the token that reads it. */
export function createStoredCapability<T>(namespace: string, farmId: number, payload: T, ttlSeconds: number, now = new Date()): { token: string, capability: StoredCapability<T> } {
  if (!Number.isSafeInteger(farmId) || farmId <= 0)
    throw new RangeError('A holding is required.')
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)
    throw new RangeError('ttlSeconds must be positive.')
  const id = randomBytes(6).toString('hex')
  const secret = randomBytes(32).toString('base64url')
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + Math.floor(ttlSeconds) * 1000).toISOString()
  opsKvSet<CapabilityRow<T>>(namespace, `${farmId}:${id}`, { secretHash: hashSecret(secret), payload, createdAt, expiresAt }, Math.floor(ttlSeconds), now.getTime())
  return { token: `${farmId}.${id}.${secret}`, capability: { farmId, id, payload, createdAt, expiresAt } }
}

/** Split a token into its parts, or null when it is not one. */
export function parseCapabilityToken(token: string): { farmId: number, id: string, secret: string } | null {
  const parts = String(token ?? '').trim().split('.')
  if (parts.length !== 3)
    return null
  const [farmRaw, id, secret] = parts as [string, string, string]
  const farmId = /^\d{1,12}$/.test(farmRaw) ? Number(farmRaw) : Number.NaN
  if (!Number.isSafeInteger(farmId) || farmId <= 0 || !ID_RE.test(id) || !SECRET_RE.test(secret))
    return null
  return { farmId, id, secret }
}

/** What a live, unrevoked token reads, or why it reads nothing. */
export function resolveStoredCapability<T>(namespace: string, token: string, now = new Date()): { valid: true, capability: StoredCapability<T> } | { valid: false, reason: 'invalid' | 'expired' } {
  const parsed = parseCapabilityToken(token)
  if (!parsed)
    return { valid: false, reason: 'invalid' }
  const row = opsKvGet<CapabilityRow<T>>(namespace, `${parsed.farmId}:${parsed.id}`, now.getTime())
  if (!row || typeof row.secretHash !== 'string')
    return { valid: false, reason: 'expired' }
  const a = Buffer.from(hashSecret(parsed.secret), 'utf8')
  const b = Buffer.from(row.secretHash, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { valid: false, reason: 'invalid' }
  if (Date.parse(row.expiresAt) <= now.getTime())
    return { valid: false, reason: 'expired' }
  return { valid: true, capability: { farmId: parsed.farmId, id: parsed.id, payload: row.payload, createdAt: row.createdAt, expiresAt: row.expiresAt } }
}

/** The holding's live links, newest first. */
export function listStoredCapabilities<T>(namespace: string, farmId: number, now = new Date()): StoredCapability<T>[] {
  return opsKvList<CapabilityRow<T>>(namespace, now.getTime(), false, `${farmId}:`)
    .filter(row => ID_RE.test(row.key.slice(String(farmId).length + 1)))
    .map(row => ({ farmId, id: row.key.slice(String(farmId).length + 1), payload: row.value.payload, createdAt: row.value.createdAt, expiresAt: row.value.expiresAt }))
    .filter(item => Date.parse(item.expiresAt) > now.getTime())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** End a link now. Answers whether there was one to end. */
export function revokeStoredCapability(namespace: string, farmId: number, id: string): boolean {
  if (!ID_RE.test(id))
    return false
  return opsKvDelete(namespace, `${farmId}:${id}`)
}
