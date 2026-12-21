import { db } from '@stacksjs/database'
import { holdingsOwnedOutright } from '../farmer-ownership'

/**
 * What GDPR Art. 17 erasure of one account keeps, and why.
 *
 * Everything on a holding the account owns outright goes, except records a
 * law makes the holding keep. Those are detached instead: the holding loses
 * its owner, name and place, the account is anonymized, and the record stays
 * until its retention ends. `PurgeDetachedHoldings` removes it then, and the
 * holding with it once nothing is left to keep.
 *
 * The records kept are the ones `statutory-retention.ts` names, each in one
 * place: spray and fertiliser records and incidents under legal hold here,
 * flight logs, veterinary treatment records and the automated-decision log
 * in the operational store. Missions and herd moves are working records, not
 * the statutory ones (a flight's legal record is its flight log), so they go,
 * unless a kept record stands on them.
 */

/** Plant protection records: three years from the application (PflSchG sec. 11, EU 1107/2009 Art. 67). */
export const PLANT_PROTECTION_RETENTION_YEARS = 3
/** Fertiliser records: seven years after the end of the fertilising year (DüV sec. 10(4)). */
export const FERTILISER_RETENTION_YEARS = 7

export type KeptCategory = 'plant_protection_records' | 'fertiliser_records' | 'legal_hold_incidents'

export interface KeptRecord {
  id: number
  category: KeptCategory
  /** The day the record may go, or null while a legal hold has no end date. */
  retainUntil: string | null
}

export interface HoldingErasurePlan {
  farmId: number
  kept: KeptRecord[]
}

export interface AccountErasurePlan {
  holdings: HoldingErasurePlan[]
}

/** The day a confirmed application may be deleted, or null when its date is unreadable (kept, to be safe). */
export function applicationRetainUntil(row: { lockout_id: string, applied_at: string }): string | null {
  const applied = new Date(row.applied_at)
  if (!Number.isFinite(applied.getTime()))
    return null
  if (row.lockout_id.startsWith('N:'))
    return new Date(Date.UTC(applied.getUTCFullYear() + FERTILISER_RETENTION_YEARS, 11, 31)).toISOString().slice(0, 10)
  const until = new Date(applied)
  until.setUTCFullYear(until.getUTCFullYear() + PLANT_PROTECTION_RETENTION_YEARS)
  return until.toISOString().slice(0, 10)
}

function stillRetained(retainUntil: string | null, now: Date): boolean {
  return retainUntil === null || retainUntil >= now.toISOString().slice(0, 10)
}

/**
 * The erasure plan for `userId`: their holdings and, per holding, what the
 * law keeps. Read only. Fails closed, so a plan is never built from a table
 * that could not be read.
 */
export async function planAccountErasure(userId: number, now = new Date()): Promise<AccountErasurePlan> {
  const holdings: HoldingErasurePlan[] = []
  for (const farmId of await holdingsOwnedOutright(userId))
    holdings.push({ farmId, kept: await keptRecordsOfHolding(farmId, now) })
  return { holdings }
}

/**
 * What the law still keeps on one holding: spray and fertiliser records
 * inside their retention, and incidents under a legal hold, which stay until
 * somebody releases the hold. Read only.
 */
export async function keptRecordsOfHolding(farmId: number, now = new Date()): Promise<KeptRecord[]> {
  const kept: KeptRecord[] = []
  const applications = await db.selectFrom('confirmed_applications').select(['id', 'lockout_id', 'applied_at'])
    .where('farm_id', '=', farmId).orderBy('id', 'asc').execute()
  for (const row of applications) {
    const retainUntil = applicationRetainUntil({ lockout_id: String(row.lockout_id), applied_at: String(row.applied_at) })
    if (stillRetained(retainUntil, now))
      kept.push({ id: Number(row.id), category: String(row.lockout_id).startsWith('N:') ? 'fertiliser_records' : 'plant_protection_records', retainUntil })
  }
  const holds = await db.selectFrom('security_incidents').select(['id', 'retention_expires_at'])
    .where('farm_id', '=', farmId).where('legal_hold', '=', true).where('purged_at', 'is', null).orderBy('id', 'asc').execute()
  for (const row of holds) {
    const expires = typeof row.retention_expires_at === 'string' && row.retention_expires_at.trim() ? row.retention_expires_at.slice(0, 10) : null
    kept.push({ id: Number(row.id), category: 'legal_hold_incidents', retainUntil: expires })
  }
  return kept
}

/** Kept records, summed per category, with the latest day any of them may go. */
export function summarizeKept(plan: AccountErasurePlan): Array<{ category: KeptCategory, count: number, retainUntil: string | null }> {
  const byCategory = new Map<KeptCategory, { count: number, retainUntil: string | null, open: boolean }>()
  for (const holding of plan.holdings) {
    for (const record of holding.kept) {
      const entry = byCategory.get(record.category) ?? { count: 0, retainUntil: null, open: false }
      entry.count++
      if (record.retainUntil === null)
        entry.open = true
      else if (!entry.retainUntil || record.retainUntil > entry.retainUntil)
        entry.retainUntil = record.retainUntil
      byCategory.set(record.category, entry)
    }
  }
  const order: KeptCategory[] = ['plant_protection_records', 'fertiliser_records', 'legal_hold_incidents']
  return order.filter(category => byCategory.has(category)).map((category) => {
    const entry = byCategory.get(category)!
    return { category, count: entry.count, retainUntil: entry.open ? null : entry.retainUntil }
  })
}
