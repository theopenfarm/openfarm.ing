import type { LedgerVoid } from '../ledger-void'
import { randomBytes } from 'node:crypto'
import { standing, voidLedgerEntry } from '../ledger-void'
import { opsKvGet, opsKvList, opsKvUpdate } from '../sqlite-kv'

/**
 * Veterinary Medicine & Antibiotic Withdrawal Gate (German TAMG / EU Reg. 2019/6).
 *
 * Persists herd/animal veterinary treatments (`Abgabebeleg`) in SQLite, blocks
 * milk-tank release (`Wartezeit Milch`) and slaughter dispatch (`Wartezeit Fleisch`)
 * while statutory withdrawal periods are active, and calculates the 6-month
 * antibiotic therapy frequency (`Therapiehaeufigkeit`).
 */

export const LIVESTOCK_DISPATCH_ACTIVITIES = ['milk_delivery', 'slaughter_dispatch'] as const
export type LivestockDispatchActivity = typeof LIVESTOCK_DISPATCH_ACTIVITIES[number]

/** Longer than any prescribed withdrawal period: a mistyped one would hold a herd for years. */
export const WITHDRAWAL_DAYS_MAX = 400

export interface VeterinaryTreatmentRecord extends LedgerVoid {
  id: string
  farmId: number
  herdId: number
  herdName: string
  productName: string
  activeSubstances?: string[]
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
  unavailable?: boolean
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
export const VETERINARY_TREATMENTS_NS = NS

function storageKey(farmId: number, herdId: number): string {
  return `${farmId}:${herdId}`
}

export function recordVeterinaryTreatment(input: {
  farmId: number
  herdId: number
  herdName?: string
  productName: string
  activeSubstances?: string[]
  activeSubstance?: string
  isAntibiotic?: boolean
  treatedHeadCount: number
  totalHerdHeadCount: number
  treatmentDays: number
  administeredAt?: string
  milkWithdrawalDays: number
  meatWithdrawalDays: number
  vetPrescriptionRef?: string
}): VeterinaryTreatmentRecord {
  const adminMs = input.administeredAt == null ? Date.now() : Date.parse(input.administeredAt)
  const { treatmentDays, milkWithdrawalDays: milkDays, meatWithdrawalDays: meatDays } = input
  const totalHead = input.totalHerdHeadCount
  const treatedHead = input.treatedHeadCount
  if (!Number.isFinite(adminMs) || adminMs > Date.now())
    throw new RangeError('Administration time must be valid and cannot be in the future.')
  if (![totalHead, treatedHead, treatmentDays].every(v => Number.isSafeInteger(v) && v > 0) || treatedHead > totalHead)
    throw new RangeError('Supply whole positive treatment days and head counts within the herd size.')
  if (![milkDays, meatDays].every(v => Number.isFinite(v) && v >= 0))
    throw new RangeError('Withdrawal periods must be finite and non-negative.')
  if (milkDays > WITHDRAWAL_DAYS_MAX || meatDays > WITHDRAWAL_DAYS_MAX)
    throw new RangeError(`A withdrawal period is at most ${WITHDRAWAL_DAYS_MAX} days.`)
  const endTreatmentMs = adminMs + treatmentDays * 86_400_000
  const rawSubstances = input.activeSubstances
    ?? String(input.activeSubstance ?? 'Unspecified')
      .split(/[,+/;]/)
      .map(s => s.trim())
      .filter(Boolean)
  const substances = rawSubstances.length > 0 ? rawSubstances : ['Unspecified']
  if (!Array.isArray(substances) || !substances.length || substances.some(v => typeof v !== 'string' || !v.trim())
    || new Set(substances.map(v => v.trim().toLowerCase())).size !== substances.length)
    throw new RangeError('Supply distinct, named active substances.')

  const record: VeterinaryTreatmentRecord = {
    id: `vet-${input.farmId}-${input.herdId}-${adminMs}-${randomBytes(2).toString('hex')}`,
    farmId: input.farmId,
    herdId: input.herdId,
    herdName: (input.herdName ?? `Herd ${input.herdId}`).trim().slice(0, 120),
    productName: input.productName.trim().slice(0, 120),
    activeSubstances: substances.map(v => v.trim()),
    activeSubstance: substances.join(', '),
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
  return opsKvUpdate<VeterinaryTreatmentRecord[], VeterinaryTreatmentRecord>(NS, key, (current) => {
    if (current && !Array.isArray(current))
      throw new Error('Invalid treatment ledger.')
    return { value: [...(current ?? []), record], result: record }
  })
}

/** Void a treatment entered by mistake; it stays on record and no longer holds the herd. */
export function voidVeterinaryTreatment(farmId: number, id: string, by: string, reason: string): VeterinaryTreatmentRecord | null {
  return voidLedgerEntry<VeterinaryTreatmentRecord>(NS, farmId, id, by, reason)
}

/** The treatments that count, newest first. Voided ones are left out. */
export function listVeterinaryTreatments(farmId: number, herdId?: number): VeterinaryTreatmentRecord[] {
  if (herdId !== undefined)
    return standing(opsKvGet<VeterinaryTreatmentRecord[]>(NS, storageKey(farmId, herdId), Date.now(), true) ?? [])
  const prefix = `${farmId}:`
  const out: VeterinaryTreatmentRecord[] = []
  for (const row of opsKvList<VeterinaryTreatmentRecord[]>(NS, Date.now(), true, prefix))
    out.push(...standing(row.value))
  return out.sort((a, b) => b.administeredAt.localeCompare(a.administeredAt))
}

// German TAMG Section 58(2) reserve-antibiotic classes carrying Wirkungsfaktor 3:
// 3rd/4th-generation cephalosporins, fluoroquinolones, and colistin (polymyxin E).
const RESERVE_ANTIBIOTIC_RE = /\b(?:ceftiofur|cefquinome|cefoperazone|cefovecin|cefotaxime|ceftriaxone|enrofloxacin|marbofloxacin|danofloxacin|flumequine|ciprofloxacin|pradofloxacin|orbifloxacin|difloxacin|colistin)\b/i

function substanceWeight(substance: string): number {
  return RESERVE_ANTIBIOTIC_RE.test(substance) ? 3 : 1
}

/**
 * TAMG Section 58(2) 6-month antibiotic therapy frequency:
 * sum(treatedHead * treatmentDays * sum(substanceWeight)) / sum(uniqueHerdAverageHeadCount)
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

  let totalAnimalDays = 0
  const herdHeadSamples = new Map<number, number[]>()

  for (const r of recent) {
    const subs = Array.isArray(r.activeSubstances) && r.activeSubstances.length > 0
      ? r.activeSubstances
      : String(r.activeSubstance ?? '')
          .split(/[,+/;]/)
          .map(s => s.trim())
          .filter(Boolean)
    const weightedSubstanceFactor = subs.length > 0
      ? subs.reduce((acc, s) => acc + substanceWeight(s), 0)
      : 1
    totalAnimalDays += r.treatedHeadCount * r.treatmentDays * weightedSubstanceFactor

    const herdKey = Number.isSafeInteger(r.herdId) ? r.herdId : 0
    const samples = herdHeadSamples.get(herdKey) ?? []
    samples.push(r.totalHerdHeadCount)
    herdHeadSamples.set(herdKey, samples)
  }

  // Deduplicate head counts per herd so heavily treated herds do not skew the denominator.
  let totalDeduplicatedHead = 0
  for (const samples of herdHeadSamples.values()) {
    totalDeduplicatedHead += samples.reduce((s, n) => s + n, 0) / samples.length
  }

  return Number((totalAnimalDays / Math.max(1, totalDeduplicatedHead)).toFixed(2))
}

export function checkVeterinaryDispatchClearance(
  farmId: number,
  herdId: number,
  activity: LivestockDispatchActivity,
  atIso = new Date().toISOString(),
): VeterinaryDispatchClearance {
  const parsedMs = Date.parse(atIso)
  if (!LIVESTOCK_DISPATCH_ACTIVITIES.includes(activity) || !Number.isFinite(parsedMs)) {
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
  let records: VeterinaryTreatmentRecord[]
  try {
    records = listVeterinaryTreatments(farmId, herdId)
    if (!Array.isArray(records) || records.some(r => r?.farmId !== farmId || r.herdId !== herdId || !Number.isFinite(Date.parse(r.administeredAt))))
      throw new Error('Inconsistent treatment ledger.')
  }
  catch {
    return {
      cleared: false, unavailable: true, activity, herdId, checkedAt: atIso, blockedUntil: null,
      remainingDays: 0, activeTreatments: [], halfYearTherapyFrequency: 0,
    }
  }
  const activeTreatments: VeterinaryDispatchClearance['activeTreatments'] = []
  let latestMs = 0

  for (const rec of records) {
    if (Date.parse(rec.administeredAt) > checkMs)
      continue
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
