import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { PHI_REI_LOCKOUTS_NS } from '../Support/agronomy/phi-rei-lockout'
import { FLEET_BLACKBOX_NS } from '../Support/fleet/flight-blackbox'
import { VETERINARY_TREATMENTS_NS } from '../Support/herding/veterinary-withdrawal'
import { WEBHOOK_RECEIPTS_NS } from '../Support/integrations/webhooks'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { HOLDING_SSE_RING_NS } from '../Support/realtime/stream-hub'
import { AI_ACT_LEDGER_NS } from '../Support/security/ai-act-ledger'
import { opsKvDelete, opsKvList, opsKvPurgeExpired, opsKvSet, opsKvTransaction } from '../Support/sqlite-kv'
import { LIVE_HOLDING_CEILING_DAYS, STATUTORY_RETENTION } from '../Support/statutory-retention'

/**
 * Declarative GDPR Art. 5(1)(e) Legal-Hold-Aware Retention Sweep Evaluator & Job.
 */

export interface RetentionItem {
  id: string
  category: 'security_clip' | 'webhook_receipt' | 'telemetry_snapshot' | 'ai_decision' | 'spray_record' | 'flight_log' | 'veterinary_treatment'
  createdAt: string
  legalHold: boolean
  /** The holding has no owner: a statutory record goes when its legal minimum ends. */
  holdingDetached?: boolean
}

export interface RetentionRule {
  minRetentionDays: number
  maxTtlDays: number
}

// Statutory records keep their legal minimum (statutory-retention.ts) and,
// on a holding with an owner, stay as the farmer's history up to a ceiling.
// Detached holdings lose them at the minimum (PurgeDetachedHoldings).
const DEFAULT_RULES: Record<RetentionItem['category'], RetentionRule> = {
  security_clip: { minRetentionDays: 0, maxTtlDays: 3 },
  webhook_receipt: { minRetentionDays: 7, maxTtlDays: 90 },
  telemetry_snapshot: { minRetentionDays: 0, maxTtlDays: 30 },
  ai_decision: { minRetentionDays: STATUTORY_RETENTION.automatedDecisions.minDays, maxTtlDays: 1825 },
  spray_record: { minRetentionDays: STATUTORY_RETENTION.plantProtection.minDays, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  flight_log: { minRetentionDays: STATUTORY_RETENTION.flightLogs.minDays, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  veterinary_treatment: { minRetentionDays: STATUTORY_RETENTION.veterinaryTreatments.minDays, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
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
    else if (ageDays > (item.holdingDetached ? rule.minRetentionDays : rule.maxTtlDays)) {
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
    namespace: WEBHOOK_RECEIPTS_NS,
    category: 'webhook_receipt',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.deliveredAt ?? e.createdAt ?? ''),
  },
  {
    namespace: AI_ACT_LEDGER_NS,
    category: 'ai_decision',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.createdAt ?? e.decidedAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || e.status === 'pending_human_review' || Boolean(e.humanReviewRequired && !e.reviewedAt),
  },
  {
    namespace: HOLDING_SSE_RING_NS,
    category: 'telemetry_snapshot',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.timestamp ?? e.ts ?? e.createdAt ?? ''),
  },
  {
    // The operator's flight log, kept by law: not telemetry.
    namespace: FLEET_BLACKBOX_NS,
    category: 'flight_log',
    getId: (e, idx) => String(e.logId ?? e.entryId ?? e.id ?? idx),
    getCreatedAt: e => String(e.flownAt ?? e.timestampIso ?? e.createdAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || Boolean(e.groundingRequired),
  },
  {
    namespace: VETERINARY_TREATMENTS_NS,
    category: 'veterinary_treatment',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.administeredAt ?? ''),
    // A withdrawal period still running keeps its record, however old.
    isLegalHold: e => [e.milkClearedAt, e.meatClearedAt]
      .some(cleared => !Number.isFinite(Date.parse(String(cleared))) || Date.parse(String(cleared)) > Date.now()),
  },
  {
    namespace: PHI_REI_LOCKOUTS_NS,
    category: 'spray_record',
    getId: (e, idx) => String(e.id ?? idx),
    getCreatedAt: e => String(e.sprayedAt ?? e.appliedAt ?? e.createdAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || [e.reiExpiresAt, e.phiExpiresAt, e.grazingExpiresAt]
      .some(expires => !Number.isFinite(Date.parse(String(expires))) || Date.parse(String(expires)) > Date.now()),
  },
]

/** Categories a law keeps (statutory-retention.ts), as opposed to working data. */
const STATUTORY_CATEGORIES: ReadonlySet<RetentionItem['category']> = new Set(['ai_decision', 'spray_record', 'flight_log', 'veterinary_treatment'])

/**
 * Sweep the operational records the specs list. With `ownedFarmIds`, only the
 * statutory records of holdings outside it (no owner, or no holding left) are
 * swept, each going when its legal minimum ends. Runs inside the caller's
 * transaction.
 */
function sweepKvSpecs(nowMs: number, ownedFarmIds?: ReadonlySet<string>): { scanned: number, purged: number, held: number } {
  let scanned = 0
  let purged = 0
  let held = 0
  for (const spec of KV_SWEEP_SPECS) {
    if (ownedFarmIds && !STATUTORY_CATEGORIES.has(spec.category))
      continue
    const rows = opsKvList<Array<Record<string, unknown>> | Record<string, unknown>>(spec.namespace, nowMs)
    for (const row of rows) {
      if (ownedFarmIds && ownedFarmIds.has(row.key.split(':')[0] ?? ''))
        continue
      // A row is a list of entries, or one entry (the flight log keeps a row per flight).
      const single = !Array.isArray(row.value)
      const bucket = { ...row, value: single ? (row.value && typeof row.value === 'object' ? [row.value as Record<string, unknown>] : []) : row.value as Array<Record<string, unknown>> }
      if (bucket.value.length === 0)
        continue
      const items: RetentionItem[] = bucket.value.map((entry, idx) => ({
        id: `${bucket.key}:${spec.getId(entry, idx)}:${idx}`,
        category: spec.category,
        createdAt: spec.getCreatedAt(entry),
        legalHold: spec.isLegalHold ? spec.isLegalHold(entry) : false,
        holdingDetached: Boolean(ownedFarmIds),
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
        if (kept.length === 0) {
          opsKvDelete(spec.namespace, bucket.key)
        }
        else {
          // Preserve remaining bucket TTL on write-back instead of stripping TTL to null.
          const remainingTtlSeconds = bucket.expiresAtMs !== null
            ? Math.max(1, Math.ceil((bucket.expiresAtMs - nowMs) / 1000))
            : null
          opsKvSet(spec.namespace, bucket.key, kept, remainingTtlSeconds, nowMs)
        }
        purged += removed
      }
    }
  }

  return { scanned, purged, held }
}

/**
 * The statutory operational records (flight logs, treatment records, spray
 * lockouts, the automated-decision log) of every holding not in
 * `ownedFarmIds`: detached by account erasure, or deleted outright. Nobody
 * owns them, so each goes when its legal minimum ends. Called by
 * PurgeDetachedHoldings.
 */
export function sweepUnownedStatutoryRecords(ownedFarmIds: ReadonlySet<string>, nowMs = Date.now()): { scanned: number, purged: number, held: number } {
  return opsKvTransaction(() => sweepKvSpecs(nowMs, ownedFarmIds))
}

export default new Job({
  name: 'RunRetentionSweep',
  description: 'Evaluate statutory retention windows and legal holds across operational KV records and purge expired entries',
  queue: 'default',
  tries: 2,
  backoff: 60,
  rate: Every.Day,

  async handle() {
    const nowMs = Date.now()
    try {
      await db.deleteFrom('operation_receipts').where('expires_at', '<=', new Date(nowMs).toISOString()).execute()
      const { scanned, purged, expiredKvRows, held } = opsKvTransaction(() => {
        const expiredKvRows = opsKvPurgeExpired(nowMs)
        const { scanned, purged, held } = sweepKvSpecs(nowMs)
        return { scanned, purged, expiredKvRows, held }
      })
      log.info(`[retention:sweep] evaluated=${scanned} purged=${purged} expiredKv=${expiredKvRows} held=${held}`)
      recordScheduledJobHeartbeat('RunRetentionSweep', 'ok', `${scanned} scanned, ${purged} purged, ${expiredKvRows} ttl-expired, ${held} held`)
      return { scanned, purged, expiredKvRows, held }
    }
    catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`[retention:sweep] failed: ${message}`)
      try {
        recordScheduledJobHeartbeat('RunRetentionSweep', 'failed', message.slice(0, 200))
      }
      catch {}
      throw err
    }
  },
})
