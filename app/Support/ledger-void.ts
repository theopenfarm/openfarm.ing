import { opsKvList, opsKvUpdate } from './sqlite-kv'

/** What a corrected ledger entry carries. The entry itself is never changed or removed. */
export interface LedgerVoid {
  voidedAt?: string
  voidedBy?: string
  voidReason?: string
}

export const VOID_REASON_MAX = 200

/** The entries that count: everything not voided as a mistake. */
export function standing<T extends LedgerVoid>(entries: T[]): T[] {
  return entries.filter(entry => !entry?.voidedAt)
}

/**
 * Void one of a holding's ledger entries, which stays in the ledger with who
 * voided it, when and why. Null when the holding has no such entry in force.
 */
export function voidLedgerEntry<T extends LedgerVoid & { id: string }>(namespace: string, farmId: number, id: string, by: string, reason: string): T | null {
  const row = opsKvList<T[]>(namespace, Date.now(), true, `${farmId}:`).find(candidate => Array.isArray(candidate.value) && candidate.value.some(entry => entry.id === id))
  if (!row)
    return null
  return opsKvUpdate<T[], T | null>(namespace, row.key, (current) => {
    if (!Array.isArray(current))
      throw new Error('Invalid treatment ledger.')
    const entry = current.find(candidate => candidate.id === id && !candidate.voidedAt)
    if (!entry)
      return { value: current, result: null }
    const voided: T = { ...entry, voidedAt: new Date().toISOString(), voidedBy: by.slice(0, 200), voidReason: reason.slice(0, VOID_REASON_MAX) }
    return { value: current.map(candidate => candidate === entry ? voided : candidate), result: voided }
  })
}
