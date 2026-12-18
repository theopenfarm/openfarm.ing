import { randomBytes } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Veterinary Medicine & Antibiotic Withdrawal Gate (German TAMG / EU Reg. 2019/6).
 *
 * Persists herd/animal veterinary treatments (`Abgabebeleg`) in SQLite, blocks
 * milk-tank release (`Wartezeit Milch`) and slaughter dispatch (`Wartezeit Fleisch`)
 * while statutory withdrawal periods are active, and calculates the 6-month
 * antibiotic therapy frequency (`Therapiehaeufigkeit`).
 */

export type LivestockDispatchActivity = 'milk_delivery' | 'slaughter_dispatch'

export interface VeterinaryTreatmentRecord {
  id: string
  farmId: number
  herdId: number
  herdName: string
  productName: string
  activeSubstance: string
  isAntibiotic: boolean
  treatedHeadCount: number
  totalHerdHeadCount: number
  treatmentDays: number
  administeredAt: string
  milkWithdrawalDays: number
  milkClearedAt: string
  meatWithdrawalDays: number
  meatClearedAt: string
  vetPrescriptionRef: string
}

export interface VeterinaryDispatchClearance {
  cleared: boolean
  activity: LivestockDispatchActivity
  herdId: number
  checkedAt: string
  blockedUntil: string | null
  remainingDays: number
  activeTreatments: Array<{
    productName: string
    activeSubstance: string
    expiresAt: string
  }>
  halfYearTherapyFrequency: number
}

const NS = 'tamg_vet_withdrawals'
const RETENTION_TTL_SECONDS = 365 * 86_400

function storageKey(farmId: number, herdId: number): string {
  return `${farmId}:${herdId}`
}

export function recordVeterinaryTreatment(input: {
  farmId: number
  herdId: number
  herdName?: string
  productName: string
  activeSubstance?: string
  isAntibiotic?: boolean
  treatedHeadCount: number
  totalHerdHeadCount: number
  treatmentDays?: number
  administeredAt?: string
  milkWithdrawalDays?: number
  meatWithdrawalDays?: number
  vetPrescriptionRef?: string
}): VeterinaryTreatmentRecord {
  const adminMs = input.administeredAt && Number.isFinite(Date.parse(input.administeredAt))
    ? Date.parse(input.administeredAt)
    : Date.now()
  const rawTreatmentDays = Number(input.treatmentDays ?? 3)
  const rawMilkDays = Number(input.milkWithdrawalDays ?? 5)
  const rawMeatDays = Number(input.meatWithdrawalDays ?? 28)
  const rawTotalHead = Number(input.totalHerdHeadCount)
  const rawTreatedHead = Number(input.treatedHeadCount)

  const treatmentDays = Number.isFinite(rawTreatmentDays) && rawTreatmentDays > 0 ? Math.max(1, Math.min(30, Math.floor(rawTreatmentDays))) : 3
  const endTreatmentMs = adminMs + treatmentDays * 86_400_000
  const milkDays = Number.isFinite(rawMilkDays) && rawMilkDays >= 0 ? Math.min(90, rawMilkDays) : 5
  const meatDays = Number.isFinite(rawMeatDays) && rawMeatDays >= 0 ? Math.min(180, rawMeatDays) : 28
  const totalHead = Number.isFinite(rawTotalHead) && rawTotalHead >= 1 ? Math.floor(rawTotalHead) : 1
  const treatedHead = Number.isFinite(rawTreatedHead) && rawTreatedHead >= 1 ? Math.min(totalHead, Math.floor(rawTreatedHead)) : 1

  const record: VeterinaryTreatmentRecord = {
    id: `vet-${input.farmId}-${input.herdId}-${adminMs}-${randomBytes(2).toString('hex')}`,
    farmId: input.farmId,
    herdId: input.herdId,
    herdName: (input.herdName ?? `Herd ${input.herdId}`).trim().slice(0, 120),
    productName: input.productName.trim().slice(0, 120),
    activeSubstance: (input.activeSubstance ?? 'Unspecified').trim().slice(0, 120),
    isAntibiotic: input.isAntibiotic !== false,
    treatedHeadCount: treatedHead,
    totalHerdHeadCount: totalHead,
    treatmentDays,
    administeredAt: new Date(adminMs).toISOString(),
    milkWithdrawalDays: milkDays,
    milkClearedAt: new Date(endTreatmentMs + milkDays * 86_400_000).toISOString(),
    meatWithdrawalDays: meatDays,
    meatClearedAt: new Date(endTreatmentMs + meatDays * 86_400_000).toISOString(),
    vetPrescriptionRef: (input.vetPrescriptionRef ?? 'AuA-Beleg').trim().slice(0, 80),
  }

  const key = storageKey(input.farmId, input.herdId)
  const existing = opsKvGet<VeterinaryTreatmentRecord[]>(NS, key) ?? []
  const nowMs = Date.now()
  const isActiveOrCorrupt = (r: VeterinaryTreatmentRecord): boolean => {
    const m = Date.parse(r.milkClearedAt)
    const f = Date.parse(r.meatClearedAt)
    return !Number.isFinite(m) || !Number.isFinite(f) || m > nowMs || f > nowMs
  }
  // Never evict active statutory withdrawal periods when pruning historical records past 50 entries.
  const active = existing.filter(isActiveOrCorrupt)
  const expired = existing.filter(r => !isActiveOrCorrupt(r)).slice(-Math.max(10, 50 - active.length))
  opsKvSet(NS, key, [...expired, ...active, record], RETENTION_TTL_SECONDS)
  return record
}

export function listVeterinaryTreatments(farmId: number, herdId?: number): VeterinaryTreatmentRecord[] {
  if (herdId !== undefined)
    return opsKvGet<VeterinaryTreatmentRecord[]>(NS, storageKey(farmId, herdId)) ?? []
  const prefix = `${farmId}:`
  const out: VeterinaryTreatmentRecord[] = []
  for (const row of opsKvList<VeterinaryTreatmentRecord[]>(NS)) {
    if (row.key.startsWith(prefix))
      out.push(...row.value)
  }
  return out.sort((a, b) => b.administeredAt.localeCompare(a.administeredAt))
}

/**
 * TAMG 6-month antibiotic therapy frequency:
 * sum(treatedHead * treatmentDays * activeSubstancesCount) / averageHerdHeadCount
 */
export function computeHalfYearTherapyFrequency(
  records: VeterinaryTreatmentRecord[],
  nowMs = Date.now(),
): number {
  const cutoffMs = nowMs - 183 * 86_400_000
  const recent = records.filter((r) => {
    const t = Date.parse(r.administeredAt)
    return r.isAntibiotic && Number.isFinite(t) && t >= cutoffMs && t <= nowMs
  })
  if (recent.length === 0)
    return 0
  const totalAnimalDays = recent.reduce((sum, r) => sum + r.treatedHeadCount * r.treatmentDays, 0)
  const avgHerdSize = recent.reduce((sum, r) => sum + r.totalHerdHeadCount, 0) / recent.length
  return Number((totalAnimalDays / Math.max(1, avgHerdSize)).toFixed(2))
}

export function checkVeterinaryDispatchClearance(
  farmId: number,
  herdId: number,
  activity: LivestockDispatchActivity,
  atIso = new Date().toISOString(),
): VeterinaryDispatchClearance {
  const validActivities: readonly LivestockDispatchActivity[] = ['milk_delivery', 'slaughter_dispatch']
  const parsedMs = Date.parse(atIso)
  if (!validActivities.includes(activity) || !Number.isFinite(parsedMs)) {
    return {
      cleared: false,
      activity,
      herdId,
      checkedAt: new Date().toISOString(),
      blockedUntil: new Date(Date.now() + 86_400_000).toISOString(),
      remainingDays: 1,
      activeTreatments: [{
        productName: 'System',
        activeSubstance: 'Invalid dispatch activity or timestamp',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      }],
      halfYearTherapyFrequency: 0,
    }
  }
  const checkMs = parsedMs
  const records = listVeterinaryTreatments(farmId, herdId)
  const activeTreatments: VeterinaryDispatchClearance['activeTreatments'] = []
  let latestMs = 0

  for (const rec of records) {
    const expIso = activity === 'milk_delivery' ? rec.milkClearedAt : rec.meatClearedAt
    const expMs = Date.parse(expIso)
    if (!Number.isFinite(expMs)) {
      const failClosedMs = checkMs + 86_400_000
      activeTreatments.push({
        productName: rec.productName,
        activeSubstance: `${rec.activeSubstance} (corrupted withdrawal timestamp; fail-closed)`,
        expiresAt: new Date(failClosedMs).toISOString(),
      })
      if (failClosedMs > latestMs)
        latestMs = failClosedMs
    }
    else if (expMs > checkMs) {
      activeTreatments.push({
        productName: rec.productName,
        activeSubstance: rec.activeSubstance,
        expiresAt: expIso,
      })
      if (expMs > latestMs)
        latestMs = expMs
    }
  }

  return {
    cleared: activeTreatments.length === 0,
    activity,
    herdId,
    checkedAt: new Date(checkMs).toISOString(),
    blockedUntil: latestMs > checkMs ? new Date(latestMs).toISOString() : null,
    remainingDays: latestMs > checkMs ? Number(((latestMs - checkMs) / 86_400_000).toFixed(1)) : 0,
    activeTreatments,
    halfYearTherapyFrequency: computeHalfYearTherapyFrequency(records, checkMs),
  }
}
