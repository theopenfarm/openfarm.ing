import { log } from '@stacksjs/logging'
import { opsKvList, opsKvUpdate } from '../sqlite-kv'

/**
 * Rolling Availability SLO Error-Budget Evaluator.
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

const NS_SLO = 'platform_slo_daily'
/** The window the objective is judged over, in whole UTC days. */
const SLO_WINDOW_DAYS = 28
const SLO_FLUSH_MS = 30_000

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
