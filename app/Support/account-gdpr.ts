import { canonicalJson, sha256Hex } from './security/privacy'
import { scrubSecretsFromString } from './security/secret-scrubber'

/**
 * GDPR Art. 15 (Right of Access) & Art. 20 (Data Portability) self-service
 * personal data export builder with recursive credential/secret redaction.
 */

/** Words that make a field a credential wherever they appear in its name. */
const SENSITIVE_WORDS = new Set(['password', 'passwd', 'passphrase', 'secret', 'secrets', 'token', 'tokens', 'totp', 'otp', 'salt', 'hash', 'pin', 'pins', 'pem', 'credential', 'credentials'])
/** Word pairs that name a credential when they end a field's name (`api_key`, `privateKey`), not when they qualify it (`apiKeyId`). */
const SENSITIVE_ENDINGS = [['private', 'key'], ['recovery', 'code'], ['recovery', 'codes'], ['api', 'key'], ['signing', 'key']]

/**
 * Whether a field name names a credential. Matched on the name's words,
 * camelCase or snake_case, so `privateKeyPem` and `duress_pin_hash` are
 * caught and `footprint` or `pinned` are not.
 */
export function isSensitiveFieldName(name: string): boolean {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  if (words.some(word => SENSITIVE_WORDS.has(word)))
    return true
  return SENSITIVE_ENDINGS.some(([a, b]) => words.at(-2) === a && words.at(-1) === b)
}

export function redactPersonalSecrets(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined)
    return value
  if (depth > 12)
    return '[REDACTED_MAX_DEPTH]'
  if (typeof value === 'string')
    return scrubSecretsFromString(value)
  if (Array.isArray(value))
    return value.map(item => redactPersonalSecrets(item, depth + 1))
  if (typeof value !== 'object')
    return value

  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveFieldName(k))
      continue
    out[k] = redactPersonalSecrets(v, depth + 1)
  }
  return out
}

export function buildFarmerGdprExport(
  userId: number,
  categories: Record<string, unknown>,
  now = new Date(),
) {
  const sanitized = redactPersonalSecrets(categories) as Record<string, unknown>
  const body = {
    version: 1 as const,
    regulation: 'GDPR Art. 15 / Art. 20' as const,
    subjectUserId: userId,
    exportedAt: now.toISOString(),
    categories: sanitized,
  }
  return {
    ...body,
    exportSha256: sha256Hex(canonicalJson(body)),
  }
}

export interface FarmerErasureCategoryLock {
  category: string
  recordCount: number
  legalHoldActive?: boolean
  statutoryRetainUntil?: string | null
  legalBasis?: string
}

export function evaluateFarmerGdprErasure(
  userId: number,
  categories: readonly FarmerErasureCategoryLock[],
  now = new Date(),
) {
  const nowMs = now.getTime()
  const decisions = categories.map((item) => {
    if (item.legalHoldActive) {
      return {
        category: item.category,
        recordCount: item.recordCount,
        action: 'preserve_legal_hold' as const,
        reason: item.legalBasis || 'Locked under active Legal Hold (GDPR Art. 17(3)(e)).',
        retainUntil: item.statutoryRetainUntil ?? null,
      }
    }
    if (item.statutoryRetainUntil && new Date(item.statutoryRetainUntil).getTime() > nowMs) {
      return {
        category: item.category,
        recordCount: item.recordCount,
        action: 'anonymize_retain_statutory' as const,
        reason: item.legalBasis || 'Statutory retention applies (e.g. PflSchG §11 3-year spray journal); direct personal identifiers stripped.',
        retainUntil: item.statutoryRetainUntil,
      }
    }
    return {
      category: item.category,
      recordCount: item.recordCount,
      action: 'erase_immediately' as const,
      reason: 'Eligible for immediate erasure.',
      retainUntil: null,
    }
  })

  const canDeleteImmediately = !decisions.some(d => d.action === 'preserve_legal_hold')
  const core = {
    version: 1 as const,
    regulation: 'GDPR Art. 17' as const,
    subjectUserId: userId,
    evaluatedAt: now.toISOString(),
    canDeleteImmediately,
    decisions,
  }
  return {
    ...core,
    receiptSha256: sha256Hex(canonicalJson(core)),
  }
}
