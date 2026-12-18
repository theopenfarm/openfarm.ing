/**
 * Zero-Trust Holding ABAC Policy Engine, Open-Redirect Guard & Upstream Bulkhead Shedder.
 */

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
  if (req.subject.farmId !== req.resource.farmId) {
    return { allowed: false, matchedRuleId: 'deny-cross-tenant', reason: 'Cross-holding access denied by tenant isolation boundary.' }
  }
  if (req.action === 'delete' && req.resource.legalHold) {
    return { allowed: false, matchedRuleId: 'deny-legal-hold-delete', reason: 'Active GDPR/forensic Legal Hold forbids record deletion.' }
  }
  if (req.subject.role === 'contractor') {
    const hour = req.localHour24 ?? 12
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
  if (req.action === 'emergency_halt') {
    return { allowed: true, matchedRuleId: 'allow-emergency-halt', reason: 'Zero-friction Emergency Halt permitted for any authorized holding member.' }
  }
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
    const hostLower = parsed.hostname.toLowerCase()
    const isLocalDev = hostLower === 'localhost' || hostLower === '127.0.0.1'
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalDev && process.env.NODE_ENV !== 'production')) {
      return { safe: false, sanitizedUrl: '/dashboard', reason: 'unsafe_scheme' }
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

let activeUpstream = 0
let totalBulkheadRejected = 0
const MAX_CONCURRENT_UPSTREAM = 8

export async function runWithUpstreamBulkhead<T>(task: () => Promise<T>, maxConcurrent = MAX_CONCURRENT_UPSTREAM): Promise<T> {
  if (activeUpstream >= maxConcurrent) {
    totalBulkheadRejected += 1
    throw new Error('Upstream concurrency bulkhead saturated (HTTP 503).')
  }
  activeUpstream += 1
  try {
    return await task()
  }
  finally {
    activeUpstream = Math.max(0, activeUpstream - 1)
  }
}

export function bulkheadRejectedTotal(): number {
  return totalBulkheadRejected
}
