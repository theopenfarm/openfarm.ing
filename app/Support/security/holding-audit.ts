import { createHash } from 'node:crypto'
import { opsKvGet, opsKvSet, opsKvTransaction, opsKvUpdate } from '../sqlite-kv'
import { resolveRightmostUntrustedIp } from './network-threat-guard'
import { scrubSecretsFromObject } from './secret-scrubber'

/**
 * Holding-Scoped Security Audit Trail & Hardened CSP Violation Aggregator.
 *
 * Persists tamper-evident, secret-scrubbed security activity events per holding
 * (2FA updates, API key lifecycles, Emergency Halts, device enrollments, session
 * revocations) and safely ingests browser CSP Level 2 / Reporting API v1 telemetry.
 */

export interface HoldingAuditEntry {
  seq: number
  farmId: number
  actor: string
  action: string
  target: string
  outcome: 'allow' | 'deny' | 'warn'
  ipMasked: string
  metadata: Record<string, unknown>
  timestamp: string
  previousHash: string
  entryHash: string
}

export interface StoredCspViolation {
  documentUri: string
  blockedUri: string
  effectiveDirective: string
  disposition: 'enforce' | 'report'
  receivedAt: string
}

const AUDIT_NS = 'holding_audit_feed'
const AUDIT_CHECKPOINT_NS = 'holding_audit_checkpoint'
const CSP_NS = 'csp_violation_reports'
const MAX_AUDIT = 250
const MAX_CSP = 200

export const HOLDING_AUDIT_NS = AUDIT_NS

export function maskClientIp(rawIp?: string | null): string {
  if (!rawIp)
    return 'unknown'
  const ip = resolveRightmostUntrustedIp(rawIp)
  if (ip === 'unknown')
    return 'unknown'
  if (ip.includes('.')) {
    const parts = ip.split('.')
    if (parts.length === 4)
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`
  }
  if (ip.includes(':'))
    return `${ip.split(':').filter(Boolean).slice(0, 3).join(':')}::/48`
  return 'masked'
}

function hashAudit(body: Omit<HoldingAuditEntry, 'entryHash'>): string {
  return createHash('sha256').update(JSON.stringify(body)).digest('hex')
}

export function recordHoldingAudit(
  farmId: number,
  input: {
    actor: string
    action: string
    target: string
    outcome?: 'allow' | 'deny' | 'warn'
    ip?: string | null
    metadata?: Record<string, unknown>
  },
): HoldingAuditEntry {
  const key = String(farmId)
  return opsKvTransaction(() => {
    const list = opsKvGet<HoldingAuditEntry[]>(AUDIT_NS, key) ?? []
    const last = list[list.length - 1]
    const body: Omit<HoldingAuditEntry, 'entryHash'> = {
      seq: (last?.seq ?? 0) + 1,
      farmId,
      actor: input.actor.trim().slice(0, 120) || 'system',
      action: input.action.trim().slice(0, 80),
      target: input.target.trim().slice(0, 120),
      outcome: input.outcome ?? 'allow',
      ipMasked: maskClientIp(input.ip),
      metadata: scrubSecretsFromObject(input.metadata ?? {}),
      timestamp: new Date().toISOString(),
      previousHash: last?.entryHash ?? 'GENESIS',
    }
    const entry: HoldingAuditEntry = { ...body, entryHash: hashAudit(body) }
    const next = [...list, entry]
    if (next.length > MAX_AUDIT) {
      const evicted = next.splice(0, next.length - MAX_AUDIT)
      const lastEvicted = evicted[evicted.length - 1]
      if (lastEvicted) {
        opsKvSet(AUDIT_CHECKPOINT_NS, key, { seq: lastEvicted.seq, entryHash: lastEvicted.entryHash }, null)
      }
    }
    opsKvSet(AUDIT_NS, key, next, null)
    return entry
  })
}

export function listHoldingAudit(farmId: number, limit = 40): HoldingAuditEntry[] {
  const list = opsKvGet<HoldingAuditEntry[]>(AUDIT_NS, String(farmId)) ?? []
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(250, Math.floor(limit))) : 40
  return list.slice(-safeLimit).reverse()
}

export function latestHoldingAuditSeq(farmId: number): number {
  const list = opsKvGet<HoldingAuditEntry[]>(AUDIT_NS, String(farmId)) ?? []
  const last = list[list.length - 1]
  return last ? last.seq : 0
}

export function verifyHoldingAuditChain(farmId: number): { valid: boolean, count: number, brokenAtSeq?: number } {
  const key = String(farmId)
  const list = opsKvGet<HoldingAuditEntry[]>(AUDIT_NS, key) ?? []
  if (list.length === 0)
    return { valid: true, count: 0 }

  const first = list[0]!
  if (first.seq === 1) {
    if (first.previousHash !== 'GENESIS')
      return { valid: false, count: list.length, brokenAtSeq: first.seq }
  }
  else {
    const checkpoint = opsKvGet<{ seq: number, entryHash: string }>(AUDIT_CHECKPOINT_NS, key)
    // Fail closed when trimmed history starts past seq=1 and checkpoint is missing or mismatched.
    if (!checkpoint || first.seq !== checkpoint.seq + 1 || first.previousHash !== checkpoint.entryHash)
      return { valid: false, count: list.length, brokenAtSeq: first.seq }
  }

  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (!item)
      continue
    const { entryHash, ...rest } = item
    if (hashAudit(rest) !== entryHash)
      return { valid: false, count: list.length, brokenAtSeq: item.seq }
    const prev = i > 0 ? list[i - 1] : undefined
    if (prev && (item.previousHash !== prev.entryHash || item.seq !== prev.seq + 1))
      return { valid: false, count: list.length, brokenAtSeq: item.seq }
  }
  return { valid: true, count: list.length }
}

function sanitizeCspUri(raw: unknown): string {
  if (typeof raw !== 'string')
    return ''
  const trimmed = raw.trim().slice(0, 300)
  if (/^(?:inline|eval|data|blob|about|self|wasm-eval)$/i.test(trimmed))
    return trimmed.toLowerCase()
  try {
    const u = new URL(trimmed)
    return `${u.origin}${u.pathname}`.slice(0, 200)
  }
  catch {
    return (trimmed.split('?')[0] ?? '').split('#')[0]?.slice(0, 200) ?? ''
  }
}

export function recordCspViolationPayload(payload: unknown): StoredCspViolation[] {
  const now = new Date().toISOString()
  const parsed: StoredCspViolation[] = []

  const pushOne = (body: Record<string, unknown>) => {
    const named = body['effective-directive'] ?? body.effectiveDirective ?? body['violated-directive']
    const blocked = body['blocked-uri'] ?? body.blockedURL ?? body.blockedUri
    // Neither a directive nor an address: this is not a violation report.
    if (named === undefined && blocked === undefined)
      return
    const directive = String(named ?? 'unknown').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 48) || 'unknown'
    const blockedUri = sanitizeCspUri(blocked) || 'unknown'
    const documentUri = sanitizeCspUri(body['document-uri'] ?? body.documentURL ?? body.documentUri)
    const disp = String(body.disposition ?? 'report').toLowerCase() === 'enforce' ? 'enforce' : 'report'
    parsed.push({ documentUri, blockedUri, effectiveDirective: directive, disposition: disp, receivedAt: now })
  }

  if (Array.isArray(payload)) {
    for (const item of payload.slice(0, 20)) {
      if (!item || typeof item !== 'object')
        continue
      const rec = item as Record<string, unknown>
      if (rec.type && rec.type !== 'csp-violation')
        continue
      pushOne((rec.body && typeof rec.body === 'object' ? rec.body : rec) as Record<string, unknown>)
    }
  }
  else if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>
    pushOne((rec['csp-report'] && typeof rec['csp-report'] === 'object' ? rec['csp-report'] : rec) as Record<string, unknown>)
  }

  if (parsed.length > 0) {
    opsKvUpdate<Array<StoredCspViolation & { count?: number }>, void>(
      CSP_NS,
      'global',
      (existing) => {
        const map = new Map<string, StoredCspViolation & { count: number }>()
        for (const item of existing ?? []) {
          const k = `${item.effectiveDirective}::${item.blockedUri}::${item.documentUri}`
          const prev = map.get(k)
          if (prev) {
            prev.count += item.count ?? 1
            if (item.receivedAt > prev.receivedAt)
              prev.receivedAt = item.receivedAt
          }
          else {
            map.set(k, { ...item, count: item.count ?? 1 })
          }
        }
        for (const item of parsed) {
          const k = `${item.effectiveDirective}::${item.blockedUri}::${item.documentUri}`
          const prev = map.get(k)
          if (prev) {
            prev.count += 1
            prev.receivedAt = item.receivedAt
          }
          else {
            map.set(k, { ...item, count: 1 })
          }
        }
        const deduped = [...map.values()]
          .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
          .slice(-MAX_CSP)
        return { value: deduped, ttlSeconds: 7 * 86_400, result: undefined }
      },
    )
  }
  return parsed
}

export function listCspViolationSummary(): Array<{ effectiveDirective: string, blockedUri: string, count: number, lastSeenAt: string }> {
  const list = opsKvGet<Array<StoredCspViolation & { count?: number }>>(CSP_NS, 'global') ?? []
  const map = new Map<string, { effectiveDirective: string, blockedUri: string, count: number, lastSeenAt: string }>()
  for (const item of list) {
    const key = `${item.effectiveDirective}::${item.blockedUri}`
    const weight = Number.isFinite(item.count) && (item.count ?? 0) > 0 ? Number(item.count) : 1
    const prev = map.get(key)
    if (prev) {
      prev.count += weight
      if (item.receivedAt > prev.lastSeenAt)
        prev.lastSeenAt = item.receivedAt
    }
    else {
      map.set(key, {
        effectiveDirective: item.effectiveDirective,
        blockedUri: item.blockedUri,
        count: weight,
        lastSeenAt: item.receivedAt,
      })
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count)
}
