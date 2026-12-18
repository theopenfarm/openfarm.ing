import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { opsKvList } from '../Support/sqlite-kv'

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
    const ageDays = Math.max(0, (nowMs - Date.parse(item.createdAt)) / 86_400_000)
    const rule = DEFAULT_RULES[item.category]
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

export default new Job({
  name: 'RunRetentionSweep',
  description: 'Evaluate statutory retention windows and legal holds across operational KV records',
  queue: 'default',
  tries: 2,
  backoff: 60,
  rate: Every.Day,

  async handle() {
    const receipts = opsKvList<Array<{ id: string, deliveredAt: string }>>('webhooks:receipts')
    const items: RetentionItem[] = []
    for (const bucket of receipts) {
      for (const r of bucket.value) {
        items.push({
          id: `${bucket.key}:${r.id}`,
          category: 'webhook_receipt',
          createdAt: r.deliveredAt,
          legalHold: false,
        })
      }
    }
    const decision = evaluateRetentionSweep(items)
    log.info(`[retention:sweep] evaluated=${items.length} purge=${decision.purgeIds.length} held=${decision.heldLegalIds.length}`)
    recordScheduledJobHeartbeat('RunRetentionSweep', 'ok', `${items.length} scanned, ${decision.purgeIds.length} purgeable`)
  },
})
