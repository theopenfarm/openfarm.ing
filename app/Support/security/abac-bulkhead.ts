import { isProductionEnv } from './key-material'

/**
 * Zero-Trust Holding ABAC Policy Engine, Open-Redirect Guard & Upstream Bulkhead Shedder.
 */

const VALID_ABAC_ROLES = new Set(['owner', 'manager', 'contractor', 'auditor', 'emergency_responder'])
const EMERGENCY_HALT_ROLES = new Set(['owner', 'manager', 'contractor', 'emergency_responder'])

export interface HoldingAbacRequest {
  subject: {
    role: 'owner' | 'manager' | 'contractor' | 'auditor' | 'emergency_responder'
    farmId: number
    mfaVerified: boolean
    breakGlassActive?: boolean
    insideGeofence?: boolean
  }
  resource: {
    farmId: number
    classification: 'public' | 'internal' | 'confidential' | 'restricted_pii' | 'critical_infra'
    legalHold?: boolean
  }
  action: 'read' | 'write' | 'delete' | 'emergency_halt' | 'export_evidence'
  localHour24?: number
}

export interface HoldingAbacVerdict {
  allowed: boolean
  matchedRuleId: string | null
  reason: string
}

export function evaluateHoldingAbac(req: HoldingAbacRequest): HoldingAbacVerdict {
  // Explicit deny rules (always take precedence)
  if (!VALID_ABAC_ROLES.has(req.subject.role)) {
    return { allowed: false, matchedRuleId: 'deny-unknown-role', reason: 'Unknown ABAC subject role denied.' }
  }
  if (req.subject.farmId !== req.resource.farmId) {
    return { allowed: false, matchedRuleId: 'deny-cross-tenant', reason: 'Cross-holding access denied by tenant isolation boundary.' }
  }
  // Safety-first: authenticated operational members can always trigger Emergency Fleet Halt without MFA/geofence/night-hour friction.
  if (req.action === 'emergency_halt') {
    if (!EMERGENCY_HALT_ROLES.has(req.subject.role)) {
      return { allowed: false, matchedRuleId: 'deny-readonly-emergency-halt', reason: 'Read-only auditors cannot trigger Emergency Fleet Halt.' }
    }
    return { allowed: true, matchedRuleId: 'allow-emergency-halt', reason: 'Zero-friction Emergency Halt permitted for authorized operational holding members.' }
  }
  if (req.action === 'delete' && req.resource.legalHold !== false) {
    return req.resource.legalHold === undefined
      ? { allowed: false, matchedRuleId: 'deny-legal-hold-unknown', reason: 'Whether the record is under a Legal Hold is not known, so it may not be deleted.' }
      : { allowed: false, matchedRuleId: 'deny-legal-hold-delete', reason: 'Active GDPR/forensic Legal Hold forbids record deletion.' }
  }
  if (req.subject.role === 'contractor') {
    const hour = req.localHour24
    if (hour === undefined) {
      return { allowed: false, matchedRuleId: 'deny-contractor-hour-unknown', reason: 'Contractor access is limited to 06:00-22:00 and the local hour is not known.' }
    }
    if (!Number.isFinite(hour) || hour < 0 || hour >= 24 || hour < 6 || hour >= 22) {
      return { allowed: false, matchedRuleId: 'deny-contractor-night-hours', reason: 'Contractor write/read outside 06:00-22:00 operating window denied.' }
    }
    if (req.subject.insideGeofence !== true) {
      return { allowed: false, matchedRuleId: 'deny-contractor-outside-geofence', reason: 'Contractor request outside authorized holding geofence denied.' }
    }
  }
  if (req.resource.classification === 'critical_infra' && !req.subject.mfaVerified && !req.subject.breakGlassActive) {
    return { allowed: false, matchedRuleId: 'deny-critical-without-mfa', reason: 'Critical infrastructure operations require verified MFA step-up or active JIT break-glass.' }
  }

  // Explicit allow rules
  if (req.subject.role === 'owner' || req.subject.role === 'manager') {
    return { allowed: true, matchedRuleId: 'allow-holding-operator', reason: 'Holding owner/manager permitted.' }
  }
  if (req.subject.role === 'auditor' && (req.action === 'read' || req.action === 'export_evidence')) {
    return { allowed: true, matchedRuleId: 'allow-auditor-readonly', reason: 'Auditor permitted for read/evidence export.' }
  }
  if (req.subject.role === 'contractor' && (req.action === 'read' || req.action === 'write') && req.resource.classification !== 'critical_infra') {
    return { allowed: true, matchedRuleId: 'allow-contractor-scoped', reason: 'Geofenced daytime contractor operation permitted.' }
  }
  return { allowed: false, matchedRuleId: null, reason: 'Default deny: no ABAC allow rule matched.' }
}

export function validateHoldingRedirect(rawUrl: string | null | undefined, allowedHosts: string[] = ['openfarm.ing']): {
  safe: boolean
  sanitizedUrl: string
  reason?: string
} {
  if (!rawUrl || !rawUrl.trim()) return { safe: true, sanitizedUrl: '/dashboard' }
  const trimmed = rawUrl.trim()
  if (/[\x00-\x1f\x7f\\]/.test(trimmed) || trimmed.startsWith('//')) {
    return { safe: false, sanitizedUrl: '/dashboard', reason: 'open_redirect_blocked' }
  }
  if (trimmed.startsWith('/')) {
    return { safe: true, sanitizedUrl: trimmed }
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.username || parsed.password) {
      return { safe: false, sanitizedUrl: '/dashboard', reason: 'userinfo_not_allowed' }
    }
    const hostLower = parsed.hostname.toLowerCase()
    const isLocalDev = hostLower === 'localhost' || hostLower === '127.0.0.1'
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDev && !isProductionEnv())) {
      return { safe: false, sanitizedUrl: '/dashboard', reason: 'unsafe_scheme' }
    }
    if (parsed.protocol === 'https:' && parsed.port && parsed.port !== '443') {
      return { safe: false, sanitizedUrl: '/dashboard', reason: 'non_standard_port' }
    }
    if (!allowedHosts.map(h => h.toLowerCase()).includes(hostLower)) {
      return { safe: false, sanitizedUrl: '/dashboard', reason: 'untrusted_host' }
    }
    return { safe: true, sanitizedUrl: parsed.toString() }
  }
  catch {
    return { safe: false, sanitizedUrl: '/dashboard', reason: 'malformed_url' }
  }
}

const activeUpstreamByPartition = new Map<string, number>()
let totalBulkheadRejected = 0
const MAX_CONCURRENT_UPSTREAM = 8

export async function runWithUpstreamBulkhead<T>(
  task: () => Promise<T>,
  maxConcurrent = MAX_CONCURRENT_UPSTREAM,
  partitionKey: string | number = 'global',
): Promise<T> {
  const key = String(partitionKey)
  const current = activeUpstreamByPartition.get(key) ?? 0
  if (current >= maxConcurrent) {
    totalBulkheadRejected += 1
    throw new Error('Upstream concurrency bulkhead saturated (HTTP 503).')
  }
  activeUpstreamByPartition.set(key, current + 1)
  try {
    return await task()
  }
  finally {
    const next = (activeUpstreamByPartition.get(key) ?? 1) - 1
    if (next <= 0)
      activeUpstreamByPartition.delete(key)
    else
      activeUpstreamByPartition.set(key, next)
  }
}

export function bulkheadRejectedTotal(): number {
  return totalBulkheadRejected
}
