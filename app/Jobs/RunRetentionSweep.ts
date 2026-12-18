import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { opsKvDelete, opsKvList, opsKvPurgeExpired, opsKvSet } from '../Support/sqlite-kv'

/**
 * Declarative GDPR Art. 5(1)(e) Legal-Hold-Aware Retention Sweep Evaluator & Job.
 */

export interface RetentionItem {
  id: string
  category: 'security_clip' | 'webhook_receipt' | 'telemetry_snapshot' | 'ai_decision' | 'spray_record'
  createdAt: string
  legalHold: boolean
}

export interface RetentionRule {
  minRetentionDays: number
  maxTtlDays: number
}

const DEFAULT_RULES: Record<RetentionItem['category'], RetentionRule> = {
  security_clip: { minRetentionDays: 0, maxTtlDays: 3 },
  webhook_receipt: { minRetentionDays: 7, maxTtlDays: 90 },
  telemetry_snapshot: { minRetentionDays: 0, maxTtlDays: 30 },
  ai_decision: { minRetentionDays: 180, maxTtlDays: 1825 },
  spray_record: { minRetentionDays: 1095, maxTtlDays: 3650 },
}

export function evaluateRetentionSweep(items: RetentionItem[], nowMs = Date.now()): {
  purgeIds: string[]
  retainStatutoryIds: string[]
  heldLegalIds: string[]
  activeIds: string[]
} {
  const purgeIds: string[] = []
  const retainStatutoryIds: string[] = []
  const heldLegalIds: string[] = []
  const activeIds: string[] = []

  for (const item of items) {
    if (item.legalHold) {
      heldLegalIds.push(item.id)
      continue
    }
    const parsedMs = Date.parse(item.createdAt)
    const rule = DEFAULT_RULES[item.category]
    if (!rule || !Number.isFinite(parsedMs) || !Number.isFinite(nowMs)) {
      // Fail-safe retain records with malformed timestamps rather than treating NaN as 0 or deleting blindly.
      activeIds.push(item.id)
      continue
    }
    const ageDays = Math.max(0, (nowMs - parsedMs) / 86_400_000)
    if (ageDays < rule.minRetentionDays) {
      retainStatutoryIds.push(item.id)
    }
    else if (ageDays > rule.maxTtlDays) {
      purgeIds.push(item.id)
    }
    else {
      activeIds.push(item.id)
    }
  }

  return { purgeIds, retainStatutoryIds, heldLegalIds, activeIds }
}

interface KvArraySweepSpec {
  namespace: string
  category: RetentionItem['category']
  getId: (entry: Record<string, unknown>, idx: number) => string
  getCreatedAt: (entry: Record<string, unknown>) => string
  isLegalHold?: (entry: Record<string, unknown>) => boolean
}

const KV_SWEEP_SPECS: KvArraySweepSpec[] = [
  {
    namespace: 'webhooks:receipts',
    category: 'webhook_receipt',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.deliveredAt ?? e.createdAt ?? ''),
  },
  {
    namespace: 'holding_ai_act_decisions',
    category: 'ai_decision',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.decidedAt ?? e.createdAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || Boolean(e.humanReviewRequired && !e.reviewedAt),
  },
  {
    namespace: 'holding_sse_ring',
    category: 'telemetry_snapshot',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.ts ?? e.createdAt ?? ''),
  },
  {
    namespace: 'fleet:blackbox',
    category: 'telemetry_snapshot',
    getId: (e, idx) => String(e.entryId ?? e.id ?? idx),
    getCreatedAt: e => String(e.timestampIso ?? e.createdAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold),
  },
  {
    namespace: 'agronomy:phi_rei_lockouts',
    category: 'spray_record',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.appliedAt ?? e.createdAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold),
  },
]

export default new Job({
  name: 'RunRetentionSweep',
  description: 'Evaluate statutory retention windows and legal holds across operational KV records and purge expired entries',
  queue: 'default',
  tries: 2,
  backoff: 60,
  rate: Every.Day,

  async handle() {
    const nowMs = Date.now()
    const expiredKvRows = opsKvPurgeExpired(nowMs)
    let scanned = 0
    let purged = 0
    let held = 0

    for (const spec of KV_SWEEP_SPECS) {
      const buckets = opsKvList<Array<Record<string, unknown>>>(spec.namespace)
      for (const bucket of buckets) {
        if (!Array.isArray(bucket.value) || bucket.value.length === 0)
          continue
        const items: RetentionItem[] = bucket.value.map((entry, idx) => ({
          id: `${bucket.key}:${spec.getId(entry, idx)}:${idx}`,
          category: spec.category,
          createdAt: spec.getCreatedAt(entry),
          legalHold: spec.isLegalHold ? spec.isLegalHold(entry) : false,
        }))
        scanned += items.length
        const decision = evaluateRetentionSweep(items, nowMs)
        held += decision.heldLegalIds.length
        if (decision.purgeIds.length === 0)
          continue

        const purgeSet = new Set(decision.purgeIds)
        const kept = bucket.value.filter((_, idx) => !purgeSet.has(items[idx]!.id))
        const removed = bucket.value.length - kept.length
        if (removed > 0) {
          if (kept.length === 0)
            opsKvDelete(spec.namespace, bucket.key)
          else
            opsKvSet(spec.namespace, bucket.key, kept, null)
          purged += removed
        }
      }
    }

    log.info(`[retention:sweep] evaluated=${scanned} purged=${purged} expiredKv=${expiredKvRows} held=${held}`)
    recordScheduledJobHeartbeat('RunRetentionSweep', 'ok', `${scanned} scanned, ${purged} purged, ${expiredKvRows} ttl-expired, ${held} held`)
    return { scanned, purged, expiredKvRows, held }
  },
})
