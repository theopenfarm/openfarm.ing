import { opsKvGet, opsKvUpdate } from '../sqlite-kv'

/**
 * Rolling Availability SLO Error-Budget Evaluator & Multi-Dimensional
 * Holding Tenant Quota Guard.
 */

export interface HoldingSloSnapshot {
  targetAvailabilityPct: number
  observedAvailabilityPct: number
  totalRequests: number
  errorRequests: number
  errorBudgetRemainingPct: number
  burnRate: number
  alertState: 'healthy' | 'slow_burn' | 'fast_burn' | 'exhausted'
}

export interface QuotaPolicy {
  limit: number
  windowSeconds: number
  softWarnRatio: number
}

const DEFAULT_QUOTAS: Record<string, QuotaPolicy> = {
  api_requests: { limit: 1200, windowSeconds: 3600, softWarnRatio: 0.8 },
  flight_minutes: { limit: 600, windowSeconds: 86_400, softWarnRatio: 0.8 },
  webhook_deliveries: { limit: 500, windowSeconds: 3600, softWarnRatio: 0.8 },
  ai_decisions: { limit: 250, windowSeconds: 86_400, softWarnRatio: 0.8 },
}

const NS_QUOTA = 'holding_tenant_quota'
const NS_SLO = 'holding_slo_counters'

let globalQuotaThrottled = 0

interface SloCounters {
  total: number
  errors: number
  updatedAt: string
}

export function recordSloObservation(ok: boolean): void {
  opsKvUpdate<SloCounters, void>(
    NS_SLO,
    'global',
    (existing) => {
      const cur = existing
        ? { ...existing }
        : { total: 1000, errors: 0, updatedAt: new Date().toISOString() }
      cur.total += 1
      if (!ok)
        cur.errors += 1
      cur.updatedAt = new Date().toISOString()
      return { value: cur, ttlSeconds: null, result: undefined }
    },
  )
}

export function evaluatePlatformSlo(input?: {
  totalRequests?: number
  errorRequests?: number
  targetAvailabilityPct?: number
}): HoldingSloSnapshot {
  const stored = opsKvGet<SloCounters>(NS_SLO, 'global')
  const total = Math.max(1, input?.totalRequests ?? stored?.total ?? 1000)
  const errors = Math.max(0, input?.errorRequests ?? stored?.errors ?? 0)
  const target = input?.targetAvailabilityPct ?? 99.9
  const allowedErrorRate = Math.max(1e-6, (100 - target) / 100)
  const observedErrorRate = Math.min(1, errors / total)
  const observedAvailabilityPct = Number(((1 - observedErrorRate) * 100).toFixed(4))
  const burnRate = Number((observedErrorRate / allowedErrorRate).toFixed(2))
  const budgetConsumed = Math.min(1, observedErrorRate / allowedErrorRate)
  const errorBudgetRemainingPct = Number(((1 - budgetConsumed) * 100).toFixed(2))

  let alertState: HoldingSloSnapshot['alertState'] = 'healthy'
  if (errorBudgetRemainingPct <= 0)
    alertState = 'exhausted'
  else if (burnRate >= 14.4)
    alertState = 'fast_burn'
  else if (burnRate >= 2)
    alertState = 'slow_burn'

  return {
    targetAvailabilityPct: target,
    observedAvailabilityPct,
    totalRequests: total,
    errorRequests: errors,
    errorBudgetRemainingPct,
    burnRate,
    alertState,
  }
}

interface QuotaBucket {
  windowStartSec: number
  used: number
}

export function consumeHoldingQuota(
  farmId: number,
  dimension: keyof typeof DEFAULT_QUOTAS | string,
  amount = 1,
  nowMs = Date.now(),
): {
  allowed: boolean
  throttled: boolean
  softWarn: boolean
  used: number
  limit: number
  remaining: number
  retryAfterSeconds: number
  headers: Record<string, string>
} {
  if (!Number.isFinite(amount) || amount < 0)
    throw new RangeError('Quota consumption amount must be a finite non-negative number.')
  const safeDim = Object.prototype.hasOwnProperty.call(DEFAULT_QUOTAS, dimension)
    ? String(dimension)
    : 'custom'
  const policy = Object.prototype.hasOwnProperty.call(DEFAULT_QUOTAS, dimension)
    ? DEFAULT_QUOTAS[dimension]!
    : { limit: 500, windowSeconds: 3600, softWarnRatio: 0.8 }
  const nowSec = Math.floor(nowMs / 1000)
  const windowStartSec = Math.floor(nowSec / policy.windowSeconds) * policy.windowSeconds
  const resetSec = windowStartSec + policy.windowSeconds
  const key = `${farmId}:${safeDim}`

  return opsKvUpdate<QuotaBucket, {
    allowed: boolean
    throttled: boolean
    softWarn: boolean
    used: number
    limit: number
    remaining: number
    retryAfterSeconds: number
    headers: Record<string, string>
  }>(
    NS_QUOTA,
    key,
    (existing) => {
      const bucket: QuotaBucket = existing && existing.windowStartSec === windowStartSec
        ? { ...existing }
        : { windowStartSec, used: 0 }

      const nextUsed = bucket.used + amount
      if (nextUsed > policy.limit) {
        globalQuotaThrottled += 1
        const retryAfterSeconds = Math.max(1, resetSec - nowSec)
        const remaining = Math.max(0, policy.limit - bucket.used)
        return {
          value: bucket,
          ttlSeconds: policy.windowSeconds * 2,
          result: {
            allowed: false,
            throttled: true,
            softWarn: true,
            used: bucket.used,
            limit: policy.limit,
            remaining,
            retryAfterSeconds,
            headers: {
              'X-Quota-Dimension': safeDim,
              'X-Quota-Limit': String(policy.limit),
              'X-Quota-Remaining': String(remaining),
              'X-Quota-Reset': String(resetSec),
              'Retry-After': String(retryAfterSeconds),
            } as Record<string, string>,
          },
        }
      }

      bucket.used = nextUsed
      const remaining = Math.max(0, policy.limit - bucket.used)
      return {
        value: bucket,
        ttlSeconds: policy.windowSeconds * 2,
        result: {
          allowed: true,
          throttled: false,
          softWarn: bucket.used >= Math.floor(policy.limit * policy.softWarnRatio),
          used: bucket.used,
          limit: policy.limit,
          remaining,
          retryAfterSeconds: 0,
          headers: {
            'X-Quota-Dimension': safeDim,
            'X-Quota-Limit': String(policy.limit),
            'X-Quota-Remaining': String(remaining),
            'X-Quota-Reset': String(resetSec),
          } as Record<string, string>,
        },
      }
    },
    nowMs,
  )
}

export function getHoldingQuotaSnapshot(farmId: number, nowMs = Date.now()): Record<string, { used: number, limit: number, remaining: number, utilizationPct: number }> {
  const nowSec = Math.floor(nowMs / 1000)
  const out: Record<string, { used: number, limit: number, remaining: number, utilizationPct: number }> = {}
  for (const [dim, policy] of Object.entries(DEFAULT_QUOTAS)) {
    const windowStartSec = Math.floor(nowSec / policy.windowSeconds) * policy.windowSeconds
    const bucket = opsKvGet<QuotaBucket>(NS_QUOTA, `${farmId}:${dim}`, nowMs)
    const used = bucket && bucket.windowStartSec === windowStartSec ? bucket.used : 0
    const remaining = Math.max(0, policy.limit - used)
    out[dim] = {
      used,
      limit: policy.limit,
      remaining,
      utilizationPct: Number(((used / policy.limit) * 100).toFixed(1)),
    }
  }
  return out
}

export function quotaThrottledTotal(): number {
  return globalQuotaThrottled
}
