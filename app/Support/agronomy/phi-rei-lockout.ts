import type { LedgerVoid } from '../ledger-void'
import { randomBytes } from 'node:crypto'
import { standing, voidLedgerEntry } from '../ledger-void'
import { opsKvGet, opsKvList, opsKvUpdate } from '../sqlite-kv'

/**
 * Pre-Harvest Interval (PHI / Wartezeit) & Re-Entry Interval (REI / Wiederbetretungsfrist)
 * Legal Lockout Gate under EU Regulation (EC) 1107/2009 and German PflSchG.
 *
 * Persists active spray treatment lockouts per parcel in SQLite so autonomous
 * herding/grazing moves, human field scouting, and harvest lot releases are
 * automatically blocked until statutory intervals expire.
 */

export const FIELD_ENTRY_ACTIVITIES = ['human_scout', 'livestock_graze', 'harvest'] as const
export type FieldEntryActivity = typeof FIELD_ENTRY_ACTIVITIES[number]

/** Longer than any label's interval: a mistyped one would lock a field for years. */
export const LOCKOUT_LIMITS = { reiHours: 720, days: 400 } as const

export interface FieldSprayLockout extends LedgerVoid {
  id: string
  farmId: number
  fieldId: number
  fieldName: string
  productName: string
  activeIngredient: string
  sprayedAt: string
  reiHours: number
  reiExpiresAt: string
  grazingBanDays: number
  grazingExpiresAt: string
  phiDays: number
  phiExpiresAt: string
}

export interface FieldEntryClearance {
  cleared: boolean
  unavailable?: boolean
  activity: FieldEntryActivity
  fieldId: number
  checkedAt: string
  blockedUntil: string | null
  remainingHours: number
  blockingLockouts: Array<{
    productName: string
    reason: string
    expiresAt: string
  }>
}

const NS = 'phi_rei_lockouts'
export const PHI_REI_LOCKOUTS_NS = NS

function storageKey(farmId: number, fieldId: number): string {
  return `${farmId}:${fieldId}`
}

export function recordFieldSprayLockout(input: {
  farmId: number
  fieldId: number
  fieldName?: string
  productName: string
  activeIngredient?: string
  sprayedAt?: string
  /** The intervals on the product label. A default shorter than the label's would clear a field too early. */
  reiHours: number
  grazingBanDays: number
  phiDays: number
}): FieldSprayLockout {
  const baseMs = input.sprayedAt == null ? Date.now() : Date.parse(input.sprayedAt)
  if (!Number.isFinite(baseMs) || baseMs > Date.now())
    throw new RangeError('Application time must be valid and cannot be in the future.')
  const { reiHours, phiDays, grazingBanDays: grazing } = input
  if (![reiHours, phiDays, grazing].every(v => Number.isFinite(v) && v >= 0))
    throw new RangeError('REI hours, PHI days and grazing days must be finite and non-negative.')
  if (reiHours > LOCKOUT_LIMITS.reiHours || phiDays > LOCKOUT_LIMITS.days || grazing > LOCKOUT_LIMITS.days)
    throw new RangeError(`REI is at most ${LOCKOUT_LIMITS.reiHours} hours, and PHI and grazing at most ${LOCKOUT_LIMITS.days} days.`)
  const grazingBanDays = Math.max(Math.ceil(reiHours / 24), grazing)

  const record: FieldSprayLockout = {
    id: `lock-${input.farmId}-${input.fieldId}-${baseMs}-${randomBytes(2).toString('hex')}`,
    farmId: input.farmId,
    fieldId: input.fieldId,
    fieldName: (input.fieldName ?? `Field ${input.fieldId}`).trim().slice(0, 120),
    productName: input.productName.trim().slice(0, 120),
    activeIngredient: (input.activeIngredient ?? '').trim().slice(0, 120),
    sprayedAt: new Date(baseMs).toISOString(),
    reiHours,
    reiExpiresAt: new Date(baseMs + reiHours * 3_600_000).toISOString(),
    grazingBanDays,
    grazingExpiresAt: new Date(baseMs + grazingBanDays * 86_400_000).toISOString(),
    phiDays,
    phiExpiresAt: new Date(baseMs + phiDays * 86_400_000).toISOString(),
  }

  const key = storageKey(input.farmId, input.fieldId)
  return opsKvUpdate<FieldSprayLockout[], FieldSprayLockout>(NS, key, (current) => {
    if (current && !Array.isArray(current))
      throw new Error('Invalid treatment ledger.')
    return { value: [...(current ?? []), record], result: record }
  })
}

/** Void a lockout entered by mistake; it stays on record and no longer locks the field. */
export function voidFieldSprayLockout(farmId: number, id: string, by: string, reason: string): FieldSprayLockout | null {
  return voidLedgerEntry<FieldSprayLockout>(NS, farmId, id, by, reason)
}

/** The lockouts that count, newest first. Voided ones are left out. */
export function listFieldSprayLockouts(farmId: number, fieldId?: number): FieldSprayLockout[] {
  if (fieldId !== undefined)
    return standing(opsKvGet<FieldSprayLockout[]>(NS, storageKey(farmId, fieldId), Date.now(), true) ?? [])
  const prefix = `${farmId}:`
  const out: FieldSprayLockout[] = []
  for (const row of opsKvList<FieldSprayLockout[]>(NS, Date.now(), true, prefix))
    out.push(...standing(row.value))
  return out.sort((a, b) => b.sprayedAt.localeCompare(a.sprayedAt))
}

export function checkFieldEntryClearance(
  farmId: number,
  fieldId: number,
  activity: FieldEntryActivity,
  atIso = new Date().toISOString(),
): FieldEntryClearance {
  const parsedAtMs = Date.parse(atIso)
  if (!FIELD_ENTRY_ACTIVITIES.includes(activity) || !Number.isFinite(parsedAtMs)) {
    return {
      cleared: false,
      activity,
      fieldId,
      checkedAt: new Date().toISOString(),
      blockedUntil: null,
      remainingHours: 24,
      blockingLockouts: [{
        productName: 'System',
        reason: 'Invalid entry activity or timestamp: field entry blocked fail-closed.',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }],
    }
  }
  const checkMs = parsedAtMs
  let lockouts: FieldSprayLockout[]
  try {
    lockouts = listFieldSprayLockouts(farmId, fieldId)
    if (!Array.isArray(lockouts) || lockouts.some(r => r?.farmId !== farmId || r.fieldId !== fieldId || !Number.isFinite(Date.parse(r.sprayedAt))))
      throw new Error('Inconsistent treatment ledger.')
  }
  catch {
    return {
      cleared: false, unavailable: true, activity, fieldId, checkedAt: atIso, blockedUntil: null,
      remainingHours: 0, blockingLockouts: [],
    }
  }
  const blockers: Array<{ productName: string, reason: string, expiresAt: string }> = []
  let latestBlockMs = 0

  for (const lock of lockouts) {
    if (Date.parse(lock.sprayedAt) > checkMs)
      continue
    let expiryIso: string
    let reason: string
    if (activity === 'human_scout') {
      expiryIso = lock.reiExpiresAt
      reason = `Re-Entry Interval (REI ${lock.reiHours}h) active after ${lock.productName}`
    }
    else if (activity === 'livestock_graze') {
      const grazingMs = Date.parse(lock.grazingExpiresAt)
      const reiMs = Date.parse(lock.reiExpiresAt)
      if (!Number.isFinite(grazingMs) || !Number.isFinite(reiMs)) {
        expiryIso = !Number.isFinite(grazingMs) ? lock.grazingExpiresAt : lock.reiExpiresAt
      }
      else {
        expiryIso = grazingMs >= reiMs ? lock.grazingExpiresAt : lock.reiExpiresAt
      }
      reason = `Livestock grazing lockout (${lock.grazingBanDays}d) active after ${lock.productName}`
    }
    else {
      expiryIso = lock.phiExpiresAt
      reason = `Pre-Harvest Interval (Wartezeit ${lock.phiDays}d) active after ${lock.productName}`
    }

    const expMs = Date.parse(expiryIso)
    if (!Number.isFinite(expMs)) {
      const failClosedMs = checkMs + 86_400_000
      blockers.push({
        productName: lock.productName,
        reason: `${reason} (corrupted lockout expiry timestamp; fail-closed)`,
        expiresAt: new Date(failClosedMs).toISOString(),
      })
      if (failClosedMs > latestBlockMs)
        latestBlockMs = failClosedMs
    }
    else if (expMs > checkMs) {
      blockers.push({ productName: lock.productName, reason, expiresAt: expiryIso })
      if (expMs > latestBlockMs)
        latestBlockMs = expMs
    }
  }

  return {
    cleared: blockers.length === 0,
    activity,
    fieldId,
    checkedAt: new Date(checkMs).toISOString(),
    blockedUntil: latestBlockMs > checkMs ? new Date(latestBlockMs).toISOString() : null,
    remainingHours: latestBlockMs > checkMs ? Number(((latestBlockMs - checkMs) / 3_600_000).toFixed(1)) : 0,
    blockingLockouts: blockers,
  }
}
