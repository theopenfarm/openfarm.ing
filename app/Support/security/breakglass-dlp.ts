import { randomUUID } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { containsRawSecret } from './secret-scrubber'

/**
 * Native `@stacksjs/auth` MFA Step-Up Policy, Holding-Scoped JIT Break-Glass
 * Privilege Elevation, and Field-Level Data Classification & Egress DLP Guard.
 */

export type BreakGlassStatus = 'pending_approval' | 'active' | 'expired' | 'revoked'

export interface HoldingBreakGlassGrant {
  id: string
  farmId: number
  actorId: string
  scope: string
  reason: string
  ticketId: string | null
  requireDualApproval: boolean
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

const NS_JIT = 'holding_jit_breakglass'
const MAX_TTL_SECONDS = 1800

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
  requireDualApproval?: boolean
  nowMs?: number
}): { ok: true, grant: HoldingBreakGlassGrant } | { ok: false, error: string } {
  if (!input.reason || input.reason.trim().length < 20)
    return { ok: false, error: 'Break-glass elevation requires a reason that says what is wrong (at least 20 characters).' }

  const normalizedScope = typeof input.scope === 'string' ? input.scope.trim() : ''
  if (!normalizedScope || normalizedScope === '*' || !HIGH_IMPACT_ACTIONS.has(normalizedScope)) {
    return {
      ok: false,
      error: `Break-glass scope must be an explicit high-impact action (${[...HIGH_IMPACT_ACTIONS].join(', ')}); wildcard "*" is forbidden.`,
    }
  }

  if (input.ttlSeconds !== undefined && (!Number.isFinite(input.ttlSeconds) || input.ttlSeconds <= 0)) {
    return { ok: false, error: 'Break-glass ttlSeconds must be a positive finite number.' }
  }

  const nowMs = input.nowMs !== undefined && Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  const ttl = Math.max(60, Math.min(MAX_TTL_SECONDS, Math.floor(input.ttlSeconds ?? 900)))
  const requireDualApproval = input.requireDualApproval ?? true
  const grant: HoldingBreakGlassGrant = {
    id: `jit_${randomUUID().slice(0, 12)}`,
    farmId: input.farmId,
    actorId: input.actorId.trim(),
    scope: normalizedScope,
    reason: input.reason.trim().slice(0, 240),
    ticketId: input.ticketId ? input.ticketId.trim().slice(0, 64) : null,
    requireDualApproval,
    approvedBy: requireDualApproval ? null : input.actorId.trim(),
    status: requireDualApproval ? 'pending_approval' : 'active',
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + ttl * 1000).toISOString(),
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
    metadata: { grantId: grant.id, requireDualApproval, ttlSeconds: ttl, ticketId: grant.ticketId },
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
  const list = loadGrants(farmId)
  const grant = list.find(g => g.id === grantId)
  if (!grant)
    return { ok: false, error: 'Break-glass grant not found on this holding.' }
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
  if (!scope || scope === '*')
    return false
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

export interface MfaStepUpPosture {
  action: string
  stepUpRequired: boolean
  satisfied: boolean
  satisfiedBy: 'totp' | 'passkey' | 'break_glass' | 'none'
  guidance: string
}

export const HIGH_IMPACT_ACTIONS = new Set([
  'emergency_halt_override',
  'legal_hold_release',
  'api_key_bulk_revoke',
  'firmware_key_rotate',
  'siem_unredacted_export',
])

export function evaluateMfaStepUpPosture(input: {
  farmId: number
  actorId: string
  action: string
  hasTotpEnrolled: boolean
  hasPasskeyEnrolled: boolean
  recentStepUpVerified: boolean
  nowMs?: number
}): MfaStepUpPosture {
  const stepUpRequired = HIGH_IMPACT_ACTIONS.has(input.action)
  if (!stepUpRequired) {
    return {
      action: input.action,
      stepUpRequired: false,
      satisfied: true,
      satisfiedBy: 'none',
      guidance: 'Standard authenticated session is sufficient for this operation.',
    }
  }
  if (input.recentStepUpVerified && input.hasPasskeyEnrolled) {
    return {
      action: input.action,
      stepUpRequired: true,
      satisfied: true,
      satisfiedBy: 'passkey',
      guidance: 'Verified via native @stacksjs/auth passkey step-up.',
    }
  }
  if (input.recentStepUpVerified && input.hasTotpEnrolled) {
    return {
      action: input.action,
      stepUpRequired: true,
      satisfied: true,
      satisfiedBy: 'totp',
      guidance: 'Verified via native @stacksjs/auth TOTP two-factor step-up.',
    }
  }
  if (isHoldingBreakGlassActive(input.farmId, input.actorId, input.action, input.nowMs)) {
    return {
      action: input.action,
      stepUpRequired: true,
      satisfied: true,
      satisfiedBy: 'break_glass',
      guidance: 'Authorized via active dual-approved JIT break-glass elevation.',
    }
  }
  return {
    action: input.action,
    stepUpRequired: true,
    satisfied: false,
    satisfiedBy: 'none',
    guidance: 'Enroll TOTP or Passkey via @stacksjs/auth (/two-factor/setup) or obtain dual-approved JIT break-glass.',
  }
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
