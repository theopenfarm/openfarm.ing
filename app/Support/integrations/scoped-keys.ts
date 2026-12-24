import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { opsKvDelete, opsKvGet, opsKvList, opsKvSet, opsKvTransaction, opsKvUpdate } from '../sqlite-kv'

/**
 * SQLite-persisted Holding-Scoped Machine API Keys (`of_live_<keyId>_<secret>`)
 * for edge docks, VdS control rooms, and FMIS integrations.
 */

export const API_KEY_SCOPES = [
  'edge:ingest',
  'fmis:read',
  'fmis:write',
  'prescriptions:read',
  'security:read',
  'security:write',
  'calendar:read',
  'fleet:read',
  'fleet:write',
  'flights:write',
] as const

export type ApiKeyScope = typeof API_KEY_SCOPES[number]

export interface FarmApiKeyRecord {
  id: string
  farmId: number
  userId: number
  prefix: string
  previousPrefix?: string | null
  tokenHash: string
  previousTokenHash?: string | null
  previousValidUntil?: string | null
  label: string
  scopes: string[]
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
}

const NS_KEYS = 'api_keys:farm'
const NS_KEY_INDEX = 'api_keys:prefix_idx'
const MAX_ACTIVE_KEYS_PER_FARM = 25

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

function digestEqual(aHex: string, bHex: string): boolean {
  if (typeof aHex !== 'string' || typeof bHex !== 'string')
    return false
  if (!SHA256_HEX_RE.test(aHex) || !SHA256_HEX_RE.test(bHex))
    return false
  return timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'))
}

function loadFarmKeys(farmId: number): FarmApiKeyRecord[] {
  return opsKvGet<FarmApiKeyRecord[]>(NS_KEYS, String(farmId)) ?? []
}

/** Still usable: neither revoked nor past its end date, by the same rule `verifyFarmApiKey` applies. */
function isKeyLive(key: FarmApiKeyRecord, nowMs: number): boolean {
  return !key.revokedAt && !(key.expiresAt && new Date(key.expiresAt).getTime() <= nowMs)
}

function saveFarmKeys(farmId: number, keys: FarmApiKeyRecord[]): void {
  opsKvSet(NS_KEYS, String(farmId), keys)
}

/**
 * Take a fresh key id and its place in the global prefix index. Ids are 8
 * random bytes, and an id already in the index (a live key, or one rotated out
 * and still in its grace period) is never reused: another one is drawn. Runs
 * inside the caller's transaction.
 */
function claimKeyPrefix(farmId: number, nowMs: number): { keyId: string, prefix: string } {
  for (let attempt = 0; attempt < 5; attempt++) {
    const keyId = randomBytes(8).toString('hex')
    const prefix = `of_live_${keyId}`
    if (opsKvGet<number>(NS_KEY_INDEX, prefix, nowMs) != null)
      continue
    opsKvSet(NS_KEY_INDEX, prefix, farmId, null, nowMs)
    return { keyId, prefix }
  }
  throw new Error('Could not draw an unused API key id.')
}

export function createFarmApiKey(input: {
  farmId: number
  userId: number
  label: string
  scopes: readonly string[]
  expiresInDays?: number
  now?: Date
}): { plaintext: string, record: FarmApiKeyRecord } {
  const now = input.now ?? new Date()
  const validScopes = [...new Set(input.scopes.filter(s => (API_KEY_SCOPES as readonly string[]).includes(s)))]
  if (validScopes.length === 0)
    throw new RangeError('At least one valid API key scope is required.')

  const rawDays = input.expiresInDays
  const safeDays = rawDays === undefined
    ? 90
    : (typeof rawDays === 'number' && Number.isFinite(rawDays) && rawDays > 0 ? Math.min(365, Math.floor(rawDays)) : 90)

  return opsKvTransaction(() => {
    const list = loadFarmKeys(input.farmId)
    const activeCount = list.filter(k => isKeyLive(k, now.getTime())).length
    if (activeCount >= MAX_ACTIVE_KEYS_PER_FARM)
      throw new RangeError(`Maximum of ${MAX_ACTIVE_KEYS_PER_FARM} active API keys per holding reached.`)
    const { keyId, prefix } = claimKeyPrefix(input.farmId, now.getTime())
    const plaintext = `${prefix}_${randomBytes(24).toString('base64url')}`
    const record: FarmApiKeyRecord = {
      id: `key_${keyId}`,
      farmId: input.farmId,
      userId: input.userId,
      prefix,
      tokenHash: sha256(plaintext),
      label: input.label.trim().slice(0, 120) || 'Edge Integration Key',
      scopes: validScopes,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + safeDays * 86_400_000).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    }
    list.unshift(record)
    saveFarmKeys(input.farmId, list)
    return { plaintext, record }
  })
}

export function listFarmApiKeys(farmId: number): Array<Omit<FarmApiKeyRecord, 'tokenHash' | 'previousTokenHash'>> {
  return loadFarmKeys(farmId).map(k => ({
    id: k.id,
    farmId: k.farmId,
    userId: k.userId,
    prefix: k.prefix,
    previousValidUntil: k.previousValidUntil,
    label: k.label,
    scopes: k.scopes,
    createdAt: k.createdAt,
    expiresAt: k.expiresAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
  }))
}

export function activeApiKeyCount(nowMs = Date.now()): number {
  let total = 0
  for (const row of opsKvList<FarmApiKeyRecord[]>(NS_KEYS))
    total += row.value.filter(k => isKeyLive(k, nowMs)).length
  return total
}

export function rotateFarmApiKey(
  farmId: number,
  keyId: string,
  graceMinutes = 60,
  now = new Date(),
): { ok: true, plaintext: string, prefix: string } | { ok: false, reason: 'not_found' | 'expired', error: string } {
  return opsKvTransaction(() => {
    const list = loadFarmKeys(farmId)
    const key = list.find(k => k.id === keyId && !k.revokedAt)
    if (!key)
      return { ok: false, reason: 'not_found', error: 'Active API key not found on this holding.' }
    // Rotation keeps the end date, so the new secret of an expired key would never work.
    if (!isKeyLive(key, now.getTime()))
      return { ok: false, reason: 'expired', error: 'This API key has expired. Create a new one instead.' }

    const next = claimKeyPrefix(farmId, now.getTime())
    const plaintext = `${next.prefix}_${randomBytes(24).toString('base64url')}`

    const prevPrefix = key.prefix
    if (key.previousPrefix && key.previousPrefix !== prevPrefix)
      opsKvDelete(NS_KEY_INDEX, key.previousPrefix)
    key.previousPrefix = prevPrefix
    key.previousTokenHash = key.tokenHash
    key.previousValidUntil = new Date(now.getTime() + Math.max(5, graceMinutes) * 60_000).toISOString()
    key.prefix = next.prefix
    key.tokenHash = sha256(plaintext)
    saveFarmKeys(farmId, list)
    opsKvSet(NS_KEY_INDEX, prevPrefix, farmId, Math.max(5, graceMinutes) * 60 + 60, now.getTime())
    return { ok: true, plaintext, prefix: key.prefix }
  })
}

export function revokeFarmApiKey(farmId: number, keyId: string): boolean {
  return opsKvTransaction(() => {
    const list = loadFarmKeys(farmId)
    const key = list.find(k => k.id === keyId)
    // A key already revoked keeps the time it was revoked, and the caller
    // learns nothing was revoked now, so it logs no second revocation.
    if (!key || key.revokedAt)
      return false
    key.revokedAt = new Date().toISOString()
    saveFarmKeys(farmId, list)
    opsKvDelete(NS_KEY_INDEX, key.prefix)
    if (key.previousPrefix)
      opsKvDelete(NS_KEY_INDEX, key.previousPrefix)
    return true
  })
}

/** How long an ended key stays listed, so a farmer can still see what it was. */
export const ENDED_KEY_DAYS = 365

/** Drop the keys that ended over a year ago. Run daily. */
export function pruneEndedApiKeys(nowMs = Date.now()): number {
  const before = nowMs - ENDED_KEY_DAYS * 86_400_000
  const old = (key: FarmApiKeyRecord) => Date.parse(key.revokedAt ?? key.expiresAt ?? '') < before
  let pruned = 0
  for (const row of opsKvList<FarmApiKeyRecord[]>(NS_KEYS, nowMs)) {
    if (!Array.isArray(row.value) || !row.value.some(old))
      continue
    pruned += opsKvTransaction(() => {
      const list = loadFarmKeys(Number(row.key))
      for (const key of list.filter(old)) {
        opsKvDelete(NS_KEY_INDEX, key.prefix)
        if (key.previousPrefix)
          opsKvDelete(NS_KEY_INDEX, key.previousPrefix)
      }
      saveFarmKeys(Number(row.key), list.filter(key => !old(key)))
      return list.filter(old).length
    })
  }
  return pruned
}

export function verifyFarmApiKey(
  plaintext: string,
  requiredScope: ApiKeyScope,
  now = new Date(),
): { valid: boolean, farmId?: number, keyId?: string, usedPreviousKey?: boolean, reason?: string } {
  const clean = plaintext.trim()
  const candidate = sha256(clean)

  const checkList = (list: FarmApiKeyRecord[]): { valid: boolean, farmId?: number, keyId?: string, usedPreviousKey?: boolean, reason?: string } | null => {
    for (const key of list) {
      if (!isKeyLive(key, now.getTime()))
        continue

      const primary = digestEqual(candidate, key.tokenHash)
      const previous = !primary
        && Boolean(key.previousTokenHash && key.previousValidUntil && new Date(key.previousValidUntil).getTime() > now.getTime())
        && digestEqual(candidate, key.previousTokenHash!)

      if (!primary && !previous)
        continue

      if (!key.scopes.includes(requiredScope))
        return { valid: false, reason: `API key lacks required scope "${requiredScope}".` }

      const nowIso = now.toISOString()
      const lastUsedMs = key.lastUsedAt ? Date.parse(key.lastUsedAt) : 0
      if (!Number.isFinite(lastUsedMs) || now.getTime() - lastUsedMs >= 60_000) {
        // Atomic conditional lastUsedAt update so concurrent revocations are never overwritten.
        opsKvUpdate<FarmApiKeyRecord[], void>(NS_KEYS, String(key.farmId), (current) => {
          const fresh = Array.isArray(current) ? current : []
          const target = fresh.find(k => k.id === key.id)
          if (target && !target.revokedAt)
            target.lastUsedAt = nowIso
          return { value: fresh, result: undefined }
        })
      }
      return { valid: true, farmId: key.farmId, keyId: key.id, usedPreviousKey: previous }
    }
    return null
  }

  // Strictly O(1) prefix-indexed lookup (prevents full-table scan DoS on spoofed prefixes)
  // 16 hex digits since ids became 8 bytes; keys issued before that have 8.
  const prefixMatch = /^(of_live_(?:[0-9a-f]{16}|[0-9a-f]{8}))_/.exec(clean)
  if (!prefixMatch) {
    return { valid: false, reason: 'Invalid API key format.' }
  }
  const indexedFarmId = opsKvGet<number>(NS_KEY_INDEX, prefixMatch[1]!, now.getTime())
  if (typeof indexedFarmId === 'number' && indexedFarmId > 0) {
    const hit = checkList(loadFarmKeys(indexedFarmId))
    if (hit)
      return hit
  }
  return { valid: false, reason: 'Invalid or expired API key.' }
}
