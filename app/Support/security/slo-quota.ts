import { log } from '@stacksjs/logging'
import { opsKvGet, opsKvList, opsKvUpdate } from '../sqlite-kv'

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
  alertState: 'no_data' | 'healthy' | 'slow_burn' | 'fast_burn' | 'exhausted'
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
const NS_SLO = 'platform_slo_daily'
/** The window the objective is judged over, in whole UTC days. */
const SLO_WINDOW_DAYS = 28
const SLO_FLUSH_MS = 30_000

let globalQuotaThrottled = 0

interface SloCounters {
  total: number
  errors: number
  updatedAt: string
}

/** Answers counted since the last write. One write per request would queue behind every other writer. */
const pending = { total: 0, errors: 0 }
let flushTimer: ReturnType<typeof setTimeout> | null = null

/** Count one answered API request. A 5xx, or no answer at all, spends the error budget. */
export function recordSloObservation(ok: boolean): void {
  pending.total += 1
  if (!ok)
    pending.errors += 1
  if (flushTimer)
    return
  flushTimer = setTimeout(() => {
    flushTimer = null
    try {
      flushSloObservations()
    }
    catch (error) {
      // The counts stay pending and go out with the next flush.
      log.warn(`[slo] counters not saved: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, SLO_FLUSH_MS)
  flushTimer.unref?.()
}

/** Add what this process counted to today's counters, which every process shares. */
export function flushSloObservations(now = new Date()): void {
  if (pending.total === 0)
    return
  const { total, errors } = pending
  opsKvUpdate<SloCounters, void>(NS_SLO, now.toISOString().slice(0, 10), (existing) => {
    return {
      value: { total: (existing?.total ?? 0) + total, errors: (existing?.errors ?? 0) + errors, updatedAt: now.toISOString() },
      ttlSeconds: (SLO_WINDOW_DAYS + 1) * 86_400,
      result: undefined,
    }
  })
  pending.total -= total
  pending.errors -= errors
}

function sloWindow(now: Date): { total: number, errors: number } {
  const first = new Date(now.getTime() - (SLO_WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10)
  const window = { total: 0, errors: 0 }
  for (const { key, value } of opsKvList<SloCounters>(NS_SLO, now.getTime())) {
    if (key < first)
      continue
    window.total += Number(value?.total) || 0
    window.errors += Number(value?.errors) || 0
  }
  return window
}

export function evaluatePlatformSlo(input?: {
  totalRequests?: number
  errorRequests?: number
  targetAvailabilityPct?: number
}, now = new Date()): HoldingSloSnapshot {
  const measured = input?.totalRequests === undefined ? sloWindow(now) : { total: input.totalRequests, errors: input.errorRequests ?? 0 }
  const total = Math.max(0, measured.total)
  const errors = Math.max(0, measured.errors)
  const target = input?.targetAvailabilityPct ?? 99.9
  const allowedErrorRate = Math.max(1e-6, (100 - target) / 100)
  const observedErrorRate = total === 0 ? 0 : Math.min(1, errors / total)
  const observedAvailabilityPct = Number(((1 - observedErrorRate) * 100).toFixed(4))
  const burnRate = Number((observedErrorRate / allowedErrorRate).toFixed(2))
  const budgetConsumed = Math.min(1, observedErrorRate / allowedErrorRate)
  const errorBudgetRemainingPct = Number(((1 - budgetConsumed) * 100).toFixed(2))

  let alertState: HoldingSloSnapshot['alertState'] = 'healthy'
  if (total === 0)
    alertState = 'no_data'
  else if (errorBudgetRemainingPct <= 0)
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
