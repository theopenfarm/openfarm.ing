import { purgeFlightFrames } from '../Support/flight-recordings'
import { timeLimit } from '../Support/job-time-limit'
import { compactStoredFiles } from '../Support/stored-files'
import type { StatutoryRetention } from '../Support/statutory-retention'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { PHI_REI_LOCKOUTS_NS } from '../Support/agronomy/phi-rei-lockout'
import { NS_EASA_OCCURRENCES } from '../Support/fleet/easa-occurrence'
import { FLEET_BLACKBOX_NS } from '../Support/fleet/flight-blackbox'
import { VETERINARY_TREATMENTS_NS } from '../Support/herding/veterinary-withdrawal'
import { pruneEndedApiKeys } from '../Support/integrations/scoped-keys'
import { WEBHOOK_RECEIPTS_NS } from '../Support/integrations/webhooks'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'
import { HOLDING_SSE_RING_NS } from '../Support/realtime/stream-hub'
import { AI_ACT_LEDGER_NS } from '../Support/security/ai-act-ledger'
import { NS_GDPR_BREACHES, NS_GDPR_DSAR } from '../Support/security/gdpr-governance'
import { opsKvDelete, opsKvList, opsKvPurgeExpired, opsKvSet, opsKvTransaction, requireOperationalStore } from '../Support/sqlite-kv'
import { pruneEndedGrants } from '../Support/team/access'
import { legalMinimumEndsMs, LIVE_HOLDING_CEILING_DAYS, STATUTORY_RETENTION } from '../Support/statutory-retention'

/**
 * Declarative GDPR Art. 5(1)(e) Legal-Hold-Aware Retention Sweep Evaluator & Job.
 */

export interface RetentionItem {
  id: string
  category: 'security_clip' | 'webhook_receipt' | 'telemetry_snapshot' | 'ai_decision' | 'spray_record' | 'flight_log' | 'veterinary_treatment' | 'aviation_occurrence' | 'gdpr_breach' | 'gdpr_dsar'
  createdAt: string
  legalHold: boolean
  /** The holding has no owner: a statutory record goes when its legal minimum ends. */
  holdingDetached?: boolean
}

export interface RetentionRule {
  /** The legal minimum, or null where the law asks for none. */
  minimum: StatutoryRetention | null
  maxTtlDays: number
}

// Statutory records keep their legal minimum (statutory-retention.ts) and,
// on a holding with an owner, stay as the farmer's history up to a ceiling.
// Detached holdings lose them at the minimum (PurgeDetachedHoldings).
const DEFAULT_RULES: Record<RetentionItem['category'], RetentionRule> = {
  security_clip: { minimum: null, maxTtlDays: 3 },
  webhook_receipt: { minimum: { minDays: 7, basis: 'operational' }, maxTtlDays: 90 },
  telemetry_snapshot: { minimum: null, maxTtlDays: 30 },
  ai_decision: { minimum: STATUTORY_RETENTION.automatedDecisions, maxTtlDays: 1825 },
  spray_record: { minimum: STATUTORY_RETENTION.plantProtection, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  flight_log: { minimum: STATUTORY_RETENTION.flightLogs, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  veterinary_treatment: { minimum: STATUTORY_RETENTION.veterinaryTreatments, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  aviation_occurrence: { minimum: STATUTORY_RETENTION.aviationOccurrences, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  gdpr_breach: { minimum: STATUTORY_RETENTION.gdprBreachRegister, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
  gdpr_dsar: { minimum: STATUTORY_RETENTION.gdprConsentAndDsarProof, maxTtlDays: LIVE_HOLDING_CEILING_DAYS },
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
    const minimumEndsMs = rule.minimum ? legalMinimumEndsMs(rule.minimum, item.createdAt) : parsedMs
    if (nowMs < minimumEndsMs) {
      retainStatutoryIds.push(item.id)
    }
    else if (item.holdingDetached ? nowMs > minimumEndsMs : ageDays > rule.maxTtlDays) {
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
  {
    namespace: NS_EASA_OCCURRENCES,
    category: 'aviation_occurrence',
    getId: (e, idx) => String(e.occurrenceId ?? idx),
    getCreatedAt: e => String(e.occurredAt ?? e.recordedAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || Boolean(e.mandatory72hReport && !e.reportedToAuthorityAt),
  },
  {
    namespace: NS_GDPR_BREACHES,
    category: 'gdpr_breach',
    getId: (e, idx) => String(e.breachId ?? idx),
    getCreatedAt: e => String(e.becameAwareAt ?? e.recordedAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || Boolean(e.notifyAuthorityRequired && !e.authorityNotifiedAt),
  },
  {
    namespace: NS_GDPR_DSAR,
    category: 'gdpr_dsar',
    getId: (e, idx) => String(e.requestId ?? idx),
    getCreatedAt: e => String(e.receivedAt ?? ''),
    isLegalHold: e => Boolean(e.legalHold) || e.status === 'open' || e.status === 'identity_pending' || Boolean(e.processingRestrictedArt18),
  },
]

/** Categories a law keeps (statutory-retention.ts), as opposed to working data. */
const STATUTORY_CATEGORIES: ReadonlySet<RetentionItem['category']> = new Set(['ai_decision', 'spray_record', 'flight_log', 'veterinary_treatment', 'aviation_occurrence', 'gdpr_breach', 'gdpr_dsar'])

type SweepBucket = ReturnType<typeof opsKvList<Array<Record<string, unknown>> | Record<string, unknown>>>[number]

/** One row's entries and which of them are due. A row is a list of entries, or one entry (the flight log keeps a row per flight). */
function assessBucket(spec: KvArraySweepSpec, bucket: SweepBucket, nowMs: number, detached: boolean) {
  const entries = (Array.isArray(bucket.value) ? bucket.value : [bucket.value]).filter(entry => entry && typeof entry === 'object')
  const items: RetentionItem[] = entries.map((entry, idx) => ({
    id: `${bucket.key}:${spec.getId(entry, idx)}:${idx}`,
    category: spec.category,
    createdAt: spec.getCreatedAt(entry),
    // Nobody is left to finish a review or release an aircraft on a holding
    // without an owner, so only a legal hold keeps its records past their term.
    legalHold: detached ? Boolean(entry.legalHold) : spec.isLegalHold?.(entry) ?? false,
    holdingDetached: detached,
  }))
  const decision = evaluateRetentionSweep(items, nowMs)
  const purge = new Set(decision.purgeIds)
  return {
    scanned: items.length,
    held: decision.heldLegalIds.length,
    kept: entries.filter((_, idx) => !purge.has(items[idx]!.id)),
    due: decision.purgeIds.length,
  }
}

/**
 * Sweep the operational records the specs list. With `ownedFarmIds`, only the
 * statutory records of holdings outside it (no owner, or no holding left) are
 * swept, each going when its legal minimum ends.
 *
 * Rows are assessed without a lock. Each row with something due is read again
 * and rewritten in a short transaction of its own, so an entry added meanwhile
 * is kept and no other writer waits for the whole sweep.
 */
function sweepKvSpecs(nowMs: number, ownedFarmIds?: ReadonlySet<string>): { scanned: number, purged: number, held: number } {
  requireOperationalStore()
  let scanned = 0
  let purged = 0
  let held = 0
  const detached = ownedFarmIds !== undefined
  for (const spec of KV_SWEEP_SPECS) {
    if (detached && !STATUTORY_CATEGORIES.has(spec.category))
      continue
    for (const row of opsKvList<SweepBucket['value']>(spec.namespace, nowMs)) {
      if (ownedFarmIds?.has(row.key.split(':')[0] ?? ''))
        continue
      const assessed = assessBucket(spec, row, nowMs, detached)
      scanned += assessed.scanned
      held += assessed.held
      if (assessed.due > 0)
        purged += purgeBucket(spec, row.key, nowMs, detached)
    }
  }

  return { scanned, purged, held }
}

function purgeBucket(spec: KvArraySweepSpec, key: string, nowMs: number, detached: boolean): number {
  return opsKvTransaction(() => {
    const row = opsKvList<SweepBucket['value']>(spec.namespace, nowMs, false, key).find(candidate => candidate.key === key)
    if (!row)
      return 0
    const { due, kept } = assessBucket(spec, row, nowMs, detached)
    if (due === 0)
      return 0
    if (kept.length === 0) {
      opsKvDelete(spec.namespace, key)
    }
    else {
      // Preserve remaining bucket TTL on write-back instead of stripping TTL to null.
      const remainingTtlSeconds = row.expiresAtMs !== null
        ? Math.max(1, Math.ceil((row.expiresAtMs - nowMs) / 1000))
        : null
      opsKvSet(spec.namespace, key, kept, remainingTtlSeconds, nowMs)
    }
    return due
  })
}

/**
 * The statutory operational records (flight logs, treatment records, spray
 * lockouts, the automated-decision log) of every holding not in
 * `ownedFarmIds`: detached by account erasure, or deleted outright. Nobody
 * owns them, so each goes when its legal minimum ends. Called by
 * PurgeDetachedHoldings.
 */
export function sweepUnownedStatutoryRecords(ownedFarmIds: ReadonlySet<string>, nowMs = Date.now()): { scanned: number, purged: number, held: number } {
  return sweepKvSpecs(nowMs, ownedFarmIds)
}

/** How long a recorded error or a failed job stays for diagnosis. Both can hold request details. */
export const DIAGNOSTIC_RETENTION_DAYS = 90
const DIAGNOSTIC_BATCH = 500

/** Delete old rows of the error and failed-job tables, a batch per statement. */
export async function purgeDiagnostics(nowMs = Date.now()): Promise<number> {
  // Rows hold SQLite's `YYYY-MM-DD HH:MM:SS` or ISO 8601. Both sort after the
  // bare date of their own day, so comparing with a date reads them alike.
  const before = new Date(nowMs - DIAGNOSTIC_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10)
  let deleted = 0
  for (const table of ['errors', 'failed_jobs'] as const) {
    for (;;) {
      const rows = await db.selectFrom(table).select(['id']).where('created_at', '<', before).orderBy('id', 'asc').limit(DIAGNOSTIC_BATCH).execute()
      if (rows.length === 0)
        break
      await db.deleteFrom(table).where('id', 'in', rows.map(row => Number(row.id))).execute()
      deleted += rows.length
    }
  }
  return deleted
}

/** Delete read notifications and delivery receipts older than 90 days, in bounded batches. */
export async function purgeOldNotifications(nowMs = Date.now()): Promise<number> {
  const before = new Date(nowMs - DIAGNOSTIC_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10)
  let deleted = 0
  try {
    const existing = await Promise.resolve(
      db.selectFrom('sqlite_master' as never)
        .select(['name' as never])
        .where('type' as never, '=', 'table')
        .where('name' as never, 'in', ['notifications', 'notification_deliveries'])
        .execute() as Promise<Array<{ name?: unknown }>>,
    ).catch(() => [])
    const tables = new Set(existing.map(r => String(r.name ?? '')))
    if (tables.has('notifications')) {
      for (;;) {
        const rows = await Promise.resolve(
          db.selectFrom('notifications')
            .select(['id'])
            .where('read_at', 'is not', null)
            .where('read_at', '<', before)
            .orderBy('id', 'asc')
            .limit(DIAGNOSTIC_BATCH)
            .execute() as Promise<Array<{ id: unknown }>>,
        ).catch(() => [])
        if (rows.length === 0)
          break
        await db.deleteFrom('notifications').where('id', 'in', rows.map(row => Number(row.id))).execute()
        deleted += rows.length
      }
    }
    if (tables.has('notification_deliveries')) {
      for (;;) {
        const rows = await Promise.resolve(
          db.selectFrom('notification_deliveries')
            .select(['id'])
            .where('created_at', '<', before)
            .orderBy('id', 'asc')
            .limit(DIAGNOSTIC_BATCH)
            .execute() as Promise<Array<{ id: unknown }>>,
        ).catch(() => [])
        if (rows.length === 0)
          break
        await db.deleteFrom('notification_deliveries').where('id', 'in', rows.map(row => Number(row.id))).execute()
        deleted += rows.length
      }
    }
  }
  catch {}
  return deleted
}

export default new Job({
  name: 'RunRetentionSweep',
  description: 'Evaluate statutory retention windows and legal holds across operational KV records and purge expired entries',
  queue: 'default',
  tries: 2,
  backoff: 60,
  rate: Every.Day,
  middleware: [timeLimit(30)],

  async handle() {
    const nowMs = Date.now()
    try {
      await db.deleteFrom('operation_receipts').where('expires_at', '<=', new Date(nowMs).toISOString()).execute()
      const diagnostics = await purgeDiagnostics(nowMs)
      const oldNotifications = await purgeOldNotifications(nowMs)
      const pictures = await purgeFlightFrames(nowMs)
      const expiredKvRows = opsKvPurgeExpired(nowMs)
      const { scanned, purged, held } = sweepKvSpecs(nowMs)
      const ended = pruneEndedGrants(nowMs) + pruneEndedApiKeys(nowMs)
      // Last: housekeeping must not keep a due record from being purged.
      await compactStoredFiles()
      log.info(`[retention:sweep] evaluated=${scanned} purged=${purged} expiredKv=${expiredKvRows} held=${held} diagnostics=${diagnostics} oldNotifications=${oldNotifications} pictures=${pictures} endedAccess=${ended}`)
      recordScheduledJobHeartbeat('RunRetentionSweep', 'ok', `${scanned} scanned, ${purged} purged, ${expiredKvRows} ttl-expired, ${held} held, ${diagnostics} old errors and failed jobs, ${oldNotifications} old notifications, ${pictures} old camera pictures, ${ended} ended grants and keys`)
      return { scanned, purged, expiredKvRows, held, diagnostics, oldNotifications, pictures, ended }
    }
    catch (err) {
      recordScheduledJobFailure('RunRetentionSweep', 'retention:sweep', err)
      throw err
    }
  },
})
