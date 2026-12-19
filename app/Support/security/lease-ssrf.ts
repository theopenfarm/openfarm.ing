import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { assertPublicOutboundUrl } from '@stacksjs/security'
import { validateOutboundWebhookUrl } from '../integrations/webhooks'
import { opsKvGet, opsKvUpdate } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * Ephemeral Secret-Lease Vault (Prefix Revocation), Hop-by-Hop SSRF Redirect Guard,
 * and Stateless AES-256-GCM AEAD Encrypted Holding Tokens.
 */

export interface HoldingSecretLease {
  leaseId: string
  farmId: number
  prefix: string
  subjectId: string
  scope: string
  issuedAt: string
  expiresAt: string
  revoked: boolean
}

const NS_LEASES = 'holding_secret_leases'

function loadLeases(farmId: number): HoldingSecretLease[] {
  return opsKvGet<HoldingSecretLease[]>(NS_LEASES, String(farmId)) ?? []
}

function pruneLeases(list: HoldingSecretLease[], nowMs = Date.now()): HoldingSecretLease[] {
  // Evict expired/revoked leases first so active leases are never pushed out by stale records.
  const active = list.filter(l => !l.revoked && Date.parse(l.expiresAt) > nowMs)
  const inactive = list.filter(l => l.revoked || Date.parse(l.expiresAt) <= nowMs)
  const keepInactive = Math.max(0, 200 - active.length)
  return [...(keepInactive > 0 ? inactive.slice(-keepInactive) : []), ...active.slice(-200)]
}

export function issueHoldingSecretLease(input: {
  farmId: number
  prefix: string
  subjectId: string
  scope: string
  ttlSeconds?: number
  actor: string
  nowMs?: number
}): HoldingSecretLease {
  const now = input.nowMs !== undefined && Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  const rawTtl = input.ttlSeconds
  const ttlSec = typeof rawTtl === 'number' && Number.isFinite(rawTtl)
    ? Math.max(60, Math.min(14_400, Math.floor(rawTtl)))
    : 900
  const cleanPrefix = String(input.prefix ?? '').trim()
  if (cleanPrefix.length < 2) {
    throw new RangeError('Secret lease prefix must be at least 2 characters')
  }
  const lease: HoldingSecretLease = {
    leaseId: `ls_${cleanPrefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 18)}_${randomUUID().slice(0, 10)}`,
    farmId: input.farmId,
    prefix: cleanPrefix,
    subjectId: String(input.subjectId ?? '').trim().slice(0, 80) || 'worker',
    scope: String(input.scope ?? '').trim().slice(0, 80) || 'read',
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlSec * 1000).toISOString(),
    revoked: false,
  }
  opsKvUpdate<HoldingSecretLease[], HoldingSecretLease>(
    NS_LEASES,
    String(input.farmId),
    (current) => {
      const next = pruneLeases([...(current ?? []), lease], now)
      return { value: next, ttlSeconds: null, result: lease }
    },
    now,
  )
  recordHoldingAudit(input.farmId, {
    actor: input.actor,
    action: 'security.lease_issued',
    target: `${lease.prefix}:${lease.subjectId}`,
    outcome: 'allow',
    metadata: { leaseId: lease.leaseId, ttlSec },
  })
  return lease
}

export function revokeHoldingLeasesByPrefix(farmId: number, prefix: string, actor: string): number {
  const cleanPrefix = String(prefix ?? '').trim()
  if (cleanPrefix.length < 2) {
    return 0
  }
  const nowMs = Date.now()
  const revokedCount = opsKvUpdate<HoldingSecretLease[], number>(
    NS_LEASES,
    String(farmId),
    (current) => {
      const list = (current ?? []).map(item => ({ ...item }))
      let count = 0
      for (const l of list) {
        if (!l.revoked && l.prefix.startsWith(cleanPrefix)) {
          l.revoked = true
          count += 1
        }
      }
      return { value: pruneLeases(list, nowMs), ttlSeconds: null, result: count }
    },
    nowMs,
  )
  if (revokedCount > 0) {
    recordHoldingAudit(farmId, {
      actor,
      action: 'security.leases_revoked_prefix',
      target: cleanPrefix,
      outcome: 'warn',
      metadata: { revokedCount },
    })
  }
  return revokedCount
}

export function isHoldingLeaseActive(farmId: number, leaseId: string, nowMs = Date.now()): boolean {
  const lease = loadLeases(farmId).find(l => l.leaseId === leaseId)
  return Boolean(lease && !lease.revoked && nowMs < Date.parse(lease.expiresAt))
}

export async function validateOutboundRedirectHopAsync(
  currentUrl: string,
  locationHeader: string,
  resolve?: (hostname: string) => Promise<string[]>,
): Promise<{
  safe: boolean
  resolvedUrl?: string
  reason?: string
}> {
  let resolvedUrl: string
  try {
    resolvedUrl = new URL(locationHeader, currentUrl).toString()
  }
  catch {
    return { safe: false, reason: 'malformed_redirect_location' }
  }
  const staticCheck = validateOutboundWebhookUrl(resolvedUrl)
  if (!staticCheck.safe)
    return { safe: false, resolvedUrl, reason: staticCheck.reason }
  try {
    await assertPublicOutboundUrl(resolvedUrl, { allowHttp: false, ...(resolve ? { resolve } : {}) })
    return { safe: true, resolvedUrl }
  }
  catch {
    return { safe: false, resolvedUrl, reason: 'redirect_dns_ssrf_blocked' }
  }
}

export function validateOutboundRedirectHop(currentUrl: string, locationHeader: string): {
  safe: boolean
  resolvedUrl?: string
  reason?: string
} {
  try {
    const resolvedUrl = new URL(locationHeader, currentUrl).toString()
    const check = validateOutboundWebhookUrl(resolvedUrl)
    return check.safe ? { safe: true, resolvedUrl } : { safe: false, resolvedUrl, reason: check.reason }
  }
  catch {
    return { safe: false, reason: 'malformed_redirect_location' }
  }
}

const MAX_AEAD_TOKEN_CHARS = 16_384

function deriveAeadKey(secret: string): Buffer {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new RangeError('AEAD token secret must be at least 16 characters')
  }
  const raw = Buffer.from(secret, 'utf8')
  try {
    return Buffer.from(hkdfSync('sha256', raw, Buffer.from('openfarm.ing:aead-token:v1', 'utf8'), Buffer.from('aes-256-gcm', 'utf8'), 32))
  }
  finally {
    raw.fill(0)
  }
}

export function sealHoldingAeadToken(
  claims: Record<string, unknown>,
  secret: string,
  aad: string,
  ttlSeconds = 900,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const safeTtl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.min(86_400, Math.floor(ttlSeconds)) : 900
  const safeNow = Number.isFinite(nowSec) && nowSec > 0 ? Math.floor(nowSec) : Math.floor(Date.now() / 1000)
  const key = deriveAeadKey(secret)
  const iv = randomBytes(12)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    cipher.setAAD(Buffer.from(aad, 'utf8'))
    const ct = Buffer.concat([cipher.update(JSON.stringify({ ...claims, iat: safeNow, exp: safeNow + safeTtl }), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `v4.local.${Buffer.concat([iv, tag, ct]).toString('base64url')}`
  }
  finally {
    key.fill(0)
  }
}

export function openHoldingAeadToken(
  token: string,
  secret: string,
  aad: string,
  nowSec = Math.floor(Date.now() / 1000),
): { valid: boolean, claims?: Record<string, unknown>, reason?: string } {
  if (typeof token !== 'string' || token.length > MAX_AEAD_TOKEN_CHARS || !token.startsWith('v4.local.'))
    return { valid: false, reason: 'malformed_token' }
  const raw = Buffer.from(token.slice('v4.local.'.length), 'base64url')
  if (raw.length < 29) return { valid: false, reason: 'malformed_token' }
  let key: Buffer
  try {
    key = deriveAeadKey(secret)
  }
  catch {
    return { valid: false, reason: 'decryption_or_aad_failed' }
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 })
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(raw.subarray(12, 28))
    const parsed = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as Record<string, unknown>
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || !Number.isFinite(nowSec) || nowSec >= parsed.exp) {
      return { valid: false, reason: 'expired' }
    }
    if (typeof parsed.iat === 'number' && (!Number.isFinite(parsed.iat) || parsed.iat > nowSec + 300)) {
      return { valid: false, reason: 'not_yet_valid' }
    }
    return { valid: true, claims: parsed }
  }
  catch {
    return { valid: false, reason: 'decryption_or_aad_failed' }
  }
  finally {
    key.fill(0)
  }
}
