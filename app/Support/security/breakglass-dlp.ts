import { randomUUID } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { containsRawSecret } from './secret-scrubber'

/**
 * Break-glass access, and field-level data classification for egress.
 *
 * Break-glass: something only the owner of a holding may do, opened to one
 * other person for a few minutes after the owner approved their request. The
 * action itself asks `isHoldingBreakGlassActive` (see
 * `SecurityLegalHoldAction`), and still asks that person to confirm who they are.
 */

export type BreakGlassStatus = 'pending_approval' | 'active' | 'expired' | 'revoked'

export interface HoldingBreakGlassGrant {
  id: string
  farmId: number
  actorId: string
  scope: string
  reason: string
  ticketId: string | null
  /** How long the access lasts once approved. */
  ttlSeconds: number
  approvedBy: string | null
  status: BreakGlassStatus
  createdAt: string
  expiresAt: string
  revokedAt: string | null
  revokedBy: string | null
}

export const DATA_CLASSIFICATION_LEVELS = ['public', 'internal', 'confidential', 'restricted_pii', 'critical_infra'] as const
export type DataClassificationLevel = typeof DATA_CLASSIFICATION_LEVELS[number]

const RANK: Record<DataClassificationLevel, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted_pii: 3,
  critical_infra: 4,
}

/** What a grant can open. Each entry is checked by the action it names. */
export const BREAK_GLASS_SCOPES = ['legal_hold_release'] as const

const NS_JIT = 'holding_jit_breakglass'
const MAX_TTL_SECONDS = 1800
/** A request nobody answered lapses after a day. */
const PENDING_SECONDS = 86_400

function loadGrants(farmId: number): HoldingBreakGlassGrant[] {
  return opsKvGet<HoldingBreakGlassGrant[]>(NS_JIT, String(farmId)) ?? []
}

function saveGrants(farmId: number, list: HoldingBreakGlassGrant[]): void {
  opsKvSet(NS_JIT, String(farmId), list.slice(-50), null)
}

function refreshGrant(grant: HoldingBreakGlassGrant, nowMs: number): HoldingBreakGlassGrant {
  const expMs = Date.parse(grant.expiresAt)
  if ((grant.status === 'active' || grant.status === 'pending_approval') && (!Number.isFinite(expMs) || nowMs >= expMs))
    grant.status = 'expired'
  return grant
}

export function requestHoldingBreakGlass(input: {
  farmId: number
  actorId: string
  scope: string
  reason: string
  ticketId?: string | null
  ttlSeconds?: number
  nowMs?: number
}): { ok: true, grant: HoldingBreakGlassGrant } | { ok: false, error: string } {
  if (!input.reason || input.reason.trim().length < 20)
    return { ok: false, error: 'Break-glass elevation requires a reason that says what is wrong (at least 20 characters).' }

  const normalizedScope = typeof input.scope === 'string' ? input.scope.trim() : ''
  if (!BREAK_GLASS_SCOPES.some(scope => scope === normalizedScope))
    return { ok: false, error: `Break-glass scope must be one of: ${BREAK_GLASS_SCOPES.join(', ')}.` }

  if (input.ttlSeconds !== undefined && (!Number.isFinite(input.ttlSeconds) || input.ttlSeconds <= 0)) {
    return { ok: false, error: 'Break-glass ttlSeconds must be a positive finite number.' }
  }

  const nowMs = input.nowMs !== undefined && Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  const ttl = Math.max(60, Math.min(MAX_TTL_SECONDS, Math.floor(input.ttlSeconds ?? 900)))
  const grant: HoldingBreakGlassGrant = {
    id: `jit_${randomUUID().slice(0, 12)}`,
    farmId: input.farmId,
    actorId: input.actorId.trim(),
    scope: normalizedScope,
    reason: input.reason.trim().slice(0, 240),
    ticketId: input.ticketId ? input.ticketId.trim().slice(0, 64) : null,
    ttlSeconds: ttl,
    approvedBy: null,
    status: 'pending_approval',
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + PENDING_SECONDS * 1000).toISOString(),
    revokedAt: null,
    revokedBy: null,
  }

  const list = loadGrants(input.farmId).map(g => refreshGrant(g, nowMs))
  list.push(grant)
  saveGrants(input.farmId, list)

  recordHoldingAudit(input.farmId, {
    actor: grant.actorId,
    action: 'security.breakglass_requested',
    target: grant.scope,
    outcome: 'warn',
    metadata: { grantId: grant.id, ttlSeconds: ttl, ticketId: grant.ticketId },
  })
  return { ok: true, grant }
}

export function approveHoldingBreakGlass(
  farmId: number,
  grantId: string,
  approverId: string,
  nowMs = Date.now(),
): { ok: true, grant: HoldingBreakGlassGrant } | { ok: false, error: string } {
  const list = loadGrants(farmId).map(g => refreshGrant(g, nowMs))
  const grant = list.find(g => g.id === grantId)
  if (!grant)
    return { ok: false, error: 'Break-glass grant not found on this holding.' }
  if (grant.status !== 'pending_approval')
    return { ok: false, error: `Cannot approve grant in status ${grant.status}.` }
  if (approverId.trim().toLowerCase() === grant.actorId.trim().toLowerCase())
    return { ok: false, error: 'Dual-approval break-glass cannot be self-approved.' }

  grant.approvedBy = approverId.trim()
  grant.status = 'active'
  // The minutes asked for start now, not when the request was made.
  grant.expiresAt = new Date(nowMs + grant.ttlSeconds * 1000).toISOString()
  saveGrants(farmId, list)

  recordHoldingAudit(farmId, {
    actor: grant.approvedBy,
    action: 'security.breakglass_approved',
    target: grant.scope,
    outcome: 'allow',
    metadata: { grantId: grant.id, elevatedActor: grant.actorId },
  })
  return { ok: true, grant }
}

export function revokeHoldingBreakGlass(
  farmId: number,
  grantId: string,
  revokedBy: string,
  nowMs = Date.now(),
): { ok: true, grant: HoldingBreakGlassGrant } | { ok: false, error: string } {
  const list = loadGrants(farmId).map(g => refreshGrant(g, nowMs))
  const grant = list.find(g => g.id === grantId)
  if (!grant)
    return { ok: false, error: 'Break-glass grant not found on this holding.' }
  if (grant.status !== 'active' && grant.status !== 'pending_approval')
    return { ok: false, error: `Cannot revoke grant in status ${grant.status}.` }
  grant.status = 'revoked'
  grant.revokedAt = new Date(nowMs).toISOString()
  grant.revokedBy = revokedBy.trim()
  saveGrants(farmId, list)

  recordHoldingAudit(farmId, {
    actor: grant.revokedBy,
    action: 'security.breakglass_revoked',
    target: grant.scope,
    outcome: 'allow',
    metadata: { grantId: grant.id },
  })
  return { ok: true, grant }
}

export function listHoldingBreakGlass(farmId: number, nowMs = Date.now()): HoldingBreakGlassGrant[] {
  return loadGrants(farmId).map(g => refreshGrant({ ...g }, nowMs))
}

export function isHoldingBreakGlassActive(farmId: number, actorId: string, scope: string, nowMs = Date.now()): boolean {
  return listHoldingBreakGlass(farmId, nowMs).some(
    g => g.status === 'active' && g.actorId === actorId && g.scope === scope,
  )
}

export function activeBreakGlassCount(nowMs = Date.now()): number {
  let count = 0
  for (const row of opsKvList<HoldingBreakGlassGrant[]>(NS_JIT)) {
    count += row.value.filter(g => refreshGrant({ ...g }, nowMs).status === 'active').length
  }
  return count
}

const DLP_RULES: Array<{ pattern: RegExp, level: DataClassificationLevel, reason: string }> = [
  { pattern: /(secret|private_?key|api_?key|mtls|signing_?key|duress|c2_?channel|dock_?credentials)/i, level: 'critical_infra', reason: 'control-plane or cyber-physical secret' },
  { pattern: /(iban|bic|email|phone|mobile|address|passport|tax_?id|license_?plate)/i, level: 'restricted_pii', reason: 'personal identifiable information' },
  { pattern: /(margin|invoice|revenue|salary|subsidy_?amount|lease)/i, level: 'confidential', reason: 'commercial financial field' },
  { pattern: /(farm_?id|operator_?id|internal_?note)/i, level: 'internal', reason: 'internal holding metadata' },
]

function matchDlp(key: string, value: unknown): { level: DataClassificationLevel, reason: string } | null {
  for (const r of DLP_RULES) {
    if (key && r.pattern.test(key))
      return { level: r.level, reason: r.reason }
  }
  if (typeof value === 'string' && value.length > 0) {
    // Scan the entire string in overlapping 8 KiB chunks so >8 KiB padding cannot hide secrets/PII.
    const chunkSize = 8192
    const overlap = 256
    let highestMatch: { level: DataClassificationLevel, reason: string } | null = null
    for (let offset = 0; offset < value.length; offset += chunkSize) {
      const start = Math.max(0, offset - overlap)
      const end = Math.min(value.length, offset + chunkSize)
      const chunk = value.slice(start, end)
      if (containsRawSecret(chunk))
        return { level: 'critical_infra', reason: 'detected raw secret or credential material' }
      if (!highestMatch) {
        if (/\b[A-Z]{2}\d{2}[A-Z0-9]{11,28}\b/.test(chunk))
          highestMatch = { level: 'restricted_pii', reason: 'detected IBAN' }
        else if (chunk.includes('@') && /\b[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9-]{1,63}(?:\.[a-zA-Z0-9-]{1,63}){1,6}\b/.test(chunk))
          highestMatch = { level: 'restricted_pii', reason: 'detected email address' }
      }
    }
    if (highestMatch)
      return highestMatch
  }
  return null
}

const MAX_DLP_DEPTH = 16
const MAX_DLP_NODES = 5000

export function evaluateHoldingEgressDlp(input: {
  destination: string
  maxAllowedLevel: DataClassificationLevel
  allowRedaction?: boolean
  payload: unknown
}): {
  allowed: boolean
  destination: string
  highestLevel: DataClassificationLevel
  blockedPaths: string[]
  redactedPayload?: unknown
} {
  const maxRank = Object.prototype.hasOwnProperty.call(RANK, input.maxAllowedLevel)
    ? RANK[input.maxAllowedLevel]
    : RANK.public
  let highest: DataClassificationLevel = 'public'
  const blockedPaths: string[] = []
  let visitedNodes = 0

  function walk(node: unknown, prefix: string, depth: number): unknown {
    visitedNodes++
    if (depth > MAX_DLP_DEPTH || visitedNodes > MAX_DLP_NODES) {
      if (RANK.critical_infra > RANK[highest])
        highest = 'critical_infra'
      blockedPaths.push(prefix || '$')
      return '[REDACTED:depth_or_size_limit]'
    }
    if (typeof node === 'string') {
      const match = matchDlp('', node)
      if (match) {
        if (RANK[match.level] > RANK[highest])
          highest = match.level
        if (RANK[match.level] > maxRank) {
          blockedPaths.push(prefix || '$')
          return `[REDACTED:${match.level}]`
        }
      }
      return node
    }
    if (node == null || typeof node !== 'object')
      return node
    if (Array.isArray(node))
      return node.map((item, idx) => walk(item, `${prefix}[${idx}]`, depth + 1))

    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const path = prefix ? `${prefix}.${k}` : k
      const match = matchDlp(k, v)
      if (match) {
        if (RANK[match.level] > RANK[highest])
          highest = match.level
        if (RANK[match.level] > maxRank) {
          blockedPaths.push(path)
          out[k] = `[REDACTED:${match.level}]`
          continue
        }
      }
      out[k] = walk(v, path, depth + 1)
    }
    return out
  }

  const redacted = walk(input.payload, '', 0)
  if (blockedPaths.length === 0) {
    return { allowed: true, destination: input.destination, highestLevel: highest, blockedPaths: [], redactedPayload: input.payload }
  }
  if (input.allowRedaction) {
    return { allowed: true, destination: input.destination, highestLevel: highest, blockedPaths, redactedPayload: redacted }
  }
  return { allowed: false, destination: input.destination, highestLevel: highest, blockedPaths }
}
