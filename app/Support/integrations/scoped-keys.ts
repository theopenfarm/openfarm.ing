import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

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
] as const

export type ApiKeyScope = typeof API_KEY_SCOPES[number]

export interface FarmApiKeyRecord {
  id: string
  farmId: number
  userId: number
  prefix: string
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

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function digestEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length)
    return false
  return timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'))
}

function loadFarmKeys(farmId: number): FarmApiKeyRecord[] {
  return opsKvGet<FarmApiKeyRecord[]>(NS_KEYS, String(farmId)) ?? []
}

function saveFarmKeys(farmId: number, keys: FarmApiKeyRecord[]): void {
  opsKvSet(NS_KEYS, String(farmId), keys)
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
  const keyId = randomBytes(4).toString('hex')
  const secret = randomBytes(24).toString('base64url')
  const plaintext = `of_live_${keyId}_${secret}`
  const validScopes = [...new Set(input.scopes.filter(s => (API_KEY_SCOPES as readonly string[]).includes(s)))]

  const record: FarmApiKeyRecord = {
    id: `key_${keyId}`,
    farmId: input.farmId,
    userId: input.userId,
    prefix: `of_live_${keyId}`,
    tokenHash: sha256(plaintext),
    label: input.label.trim().slice(0, 120) || 'Edge Integration Key',
    scopes: validScopes.length > 0 ? validScopes : ['fmis:read'],
    createdAt: now.toISOString(),
    expiresAt: input.expiresInDays && input.expiresInDays > 0
      ? new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString()
      : null,
    lastUsedAt: null,
    revokedAt: null,
  }

  const list = loadFarmKeys(input.farmId)
  list.unshift(record)
  saveFarmKeys(input.farmId, list)
  return { plaintext, record }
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

export function activeApiKeyCount(): number {
  let total = 0
  for (const row of opsKvList<FarmApiKeyRecord[]>(NS_KEYS))
    total += row.value.filter(k => !k.revokedAt).length
  return total
}

export function rotateFarmApiKey(
  farmId: number,
  keyId: string,
  graceMinutes = 60,
  now = new Date(),
): { ok: true, plaintext: string, prefix: string } | { ok: false, error: string } {
  const list = loadFarmKeys(farmId)
  const key = list.find(k => k.id === keyId && !k.revokedAt)
  if (!key)
    return { ok: false, error: 'Active API key not found on this holding.' }

  const nextId = randomBytes(4).toString('hex')
  const secret = randomBytes(24).toString('base64url')
  const plaintext = `of_live_${nextId}_${secret}`

  key.previousTokenHash = key.tokenHash
  key.previousValidUntil = new Date(now.getTime() + Math.max(5, graceMinutes) * 60_000).toISOString()
  key.prefix = `of_live_${nextId}`
  key.tokenHash = sha256(plaintext)
  saveFarmKeys(farmId, list)
  return { ok: true, plaintext, prefix: key.prefix }
}

export function revokeFarmApiKey(farmId: number, keyId: string): boolean {
  const list = loadFarmKeys(farmId)
  const key = list.find(k => k.id === keyId)
  if (!key)
    return false
  key.revokedAt = new Date().toISOString()
  saveFarmKeys(farmId, list)
  return true
}

export function verifyFarmApiKey(
  plaintext: string,
  requiredScope: ApiKeyScope,
  now = new Date(),
): { valid: boolean, farmId?: number, keyId?: string, usedPreviousKey?: boolean, reason?: string } {
  const candidate = sha256(plaintext.trim())
  const allFarms = opsKvList<FarmApiKeyRecord[]>(NS_KEYS)
  for (const entry of allFarms) {
    const list = entry.value
    for (const key of list) {
      if (key.revokedAt)
        continue
      if (key.expiresAt && new Date(key.expiresAt).getTime() <= now.getTime())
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
        key.lastUsedAt = nowIso
        saveFarmKeys(key.farmId, list)
      }
      return { valid: true, farmId: key.farmId, keyId: key.id, usedPreviousKey: previous }
    }
  }
  return { valid: false, reason: 'Invalid or expired API key.' }
}
