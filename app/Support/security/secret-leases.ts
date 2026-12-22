import { randomUUID } from 'node:crypto'
import { opsKvUpdate } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * Ephemeral secret leases, revocable by prefix.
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
