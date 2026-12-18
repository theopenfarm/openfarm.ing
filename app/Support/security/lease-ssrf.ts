import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { validateOutboundWebhookUrl } from '../integrations/webhooks'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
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

function saveLeases(farmId: number, list: HoldingSecretLease[]): void {
  opsKvSet(NS_LEASES, String(farmId), list.slice(-100), null)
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
  const now = input.nowMs ?? Date.now()
  const ttlSec = Math.max(60, Math.min(14_400, input.ttlSeconds ?? 900))
  const lease: HoldingSecretLease = {
    leaseId: `ls_${input.prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 18)}_${randomUUID().slice(0, 10)}`,
    farmId: input.farmId,
    prefix: input.prefix.trim(),
    subjectId: input.subjectId.trim(),
    scope: input.scope.trim(),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlSec * 1000).toISOString(),
    revoked: false,
  }
  const list = loadLeases(input.farmId)
  list.push(lease)
  saveLeases(input.farmId, list)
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
  const list = loadLeases(farmId)
  let revokedCount = 0
  for (const l of list) {
    if (!l.revoked && l.prefix.startsWith(prefix)) {
      l.revoked = true
      revokedCount += 1
    }
  }
  if (revokedCount > 0) {
    saveLeases(farmId, list)
    recordHoldingAudit(farmId, {
      actor,
      action: 'security.leases_revoked_prefix',
      target: prefix,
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

export function sealHoldingAeadToken(
  claims: Record<string, unknown>,
  secret: string,
  aad: string,
  ttlSeconds = 900,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const key = createHash('sha256').update(secret, 'utf8').digest()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(aad, 'utf8'))
  const ct = Buffer.concat([cipher.update(JSON.stringify({ ...claims, iat: nowSec, exp: nowSec + ttlSeconds }), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v4.local.${Buffer.concat([iv, tag, ct]).toString('base64url')}`
}

export function openHoldingAeadToken(
  token: string,
  secret: string,
  aad: string,
  nowSec = Math.floor(Date.now() / 1000),
): { valid: boolean, claims?: Record<string, unknown>, reason?: string } {
  if (!token.startsWith('v4.local.')) return { valid: false, reason: 'malformed_token' }
  const raw = Buffer.from(token.slice('v4.local.'.length), 'base64url')
  if (raw.length < 29) return { valid: false, reason: 'malformed_token' }
  try {
    const key = createHash('sha256').update(secret, 'utf8').digest()
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12))
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(raw.subarray(12, 28))
    const parsed = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as Record<string, unknown>
    if (typeof parsed.exp === 'number' && nowSec >= parsed.exp) return { valid: false, reason: 'expired' }
    return { valid: true, claims: parsed }
  }
  catch {
    return { valid: false, reason: 'decryption_or_aad_failed' }
  }
}
