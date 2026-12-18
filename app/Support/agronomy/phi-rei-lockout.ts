import { randomBytes } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Pre-Harvest Interval (PHI / Wartezeit) & Re-Entry Interval (REI / Wiederbetretungsfrist)
 * Legal Lockout Gate under EU Regulation (EC) 1107/2009 and German PflSchG.
 *
 * Persists active spray treatment lockouts per parcel in SQLite so autonomous
 * herding/grazing moves, human field scouting, and harvest lot releases are
 * automatically blocked until statutory intervals expire.
 */

export type FieldEntryActivity = 'human_scout' | 'livestock_graze' | 'harvest'

export interface FieldSprayLockout {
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
const MAX_TTL_SECONDS = 180 * 86_400

function latestLockoutExpiryMs(item: FieldSprayLockout): number {
  const phiMs = Date.parse(item.phiExpiresAt)
  const grazeMs = Date.parse(item.grazingExpiresAt)
  const reiMs = Date.parse(item.reiExpiresAt)
  // Fail closed: treat any unparseable expiry timestamp as active so corrupted records are never pruned away.
  if (!Number.isFinite(phiMs) || !Number.isFinite(grazeMs) || !Number.isFinite(reiMs))
    return Number.POSITIVE_INFINITY
  return Math.max(phiMs, grazeMs, reiMs)
}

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
  reiHours?: number
  grazingBanDays?: number
  phiDays?: number
}): FieldSprayLockout {
  const sprayedMs = input.sprayedAt ? Date.parse(input.sprayedAt) : Date.now()
  const baseMs = Number.isFinite(sprayedMs) ? sprayedMs : Date.now()
  const rawRei = Number(input.reiHours ?? 24)
  const rawPhi = Number(input.phiDays ?? 21)
  const reiHours = Number.isFinite(rawRei) && rawRei >= 0 ? Math.min(720, rawRei) : 24
  const phiDays = Number.isFinite(rawPhi) && rawPhi >= 0 ? Math.min(180, rawPhi) : 21
  const defaultGrazing = Math.min(phiDays, 14)
  const rawGrazing = Number(input.grazingBanDays ?? defaultGrazing)
  const safeGrazing = Number.isFinite(rawGrazing) && rawGrazing >= 0 ? Math.min(180, rawGrazing) : defaultGrazing
  const grazingBanDays = Math.max(Math.ceil(reiHours / 24), safeGrazing)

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
  const existing = opsKvGet<FieldSprayLockout[]>(NS, key) ?? []
  const nowMs = Date.now()
  const active = existing.filter(item => latestLockoutExpiryMs(item) > nowMs)
  const expired = existing.filter(item => latestLockoutExpiryMs(item) <= nowMs).slice(-12)
  const next = [...expired, ...active, record]
  opsKvSet(NS, key, next, MAX_TTL_SECONDS)
  return record
}

export function listFieldSprayLockouts(farmId: number, fieldId?: number): FieldSprayLockout[] {
  if (fieldId !== undefined)
    return opsKvGet<FieldSprayLockout[]>(NS, storageKey(farmId, fieldId)) ?? []
  const prefix = `${farmId}:`
  const out: FieldSprayLockout[] = []
  for (const row of opsKvList<FieldSprayLockout[]>(NS)) {
    if (row.key.startsWith(prefix))
      out.push(...row.value)
  }
  return out.sort((a, b) => b.sprayedAt.localeCompare(a.sprayedAt))
}

export function checkFieldEntryClearance(
  farmId: number,
  fieldId: number,
  activity: FieldEntryActivity,
  atIso = new Date().toISOString(),
): FieldEntryClearance {
  const validActivities: readonly FieldEntryActivity[] = ['human_scout', 'livestock_graze', 'harvest']
  const parsedAtMs = Date.parse(atIso)
  if (!validActivities.includes(activity) || !Number.isFinite(parsedAtMs)) {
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
  const lockouts = listFieldSprayLockouts(farmId, fieldId)
  const blockers: Array<{ productName: string, reason: string, expiresAt: string }> = []
  let latestBlockMs = 0

  for (const lock of lockouts) {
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
