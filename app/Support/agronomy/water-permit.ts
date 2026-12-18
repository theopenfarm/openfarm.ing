import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Water Abstraction Permit (Wasserrechtliche Erlaubnis) & Seasonal Drought-Quota Ledger.
 *
 * Persists irrigation pump withdrawals (m^3) against each well/surface-water permit
 * ceiling in SQLite, alerting at 80%/95% utilization and blocking dispatch at 100%.
 */

export interface WaterPermitRecord {
  permitId: string
  farmId: number
  sourceName: string
  seasonYear: number
  annualLimitM3: number
  usedM3: number
  utilizationPct: number
  status: 'ok' | 'warning_80' | 'critical_95' | 'exhausted_blocked'
  updatedAt: string
}

const NS = 'water_abstraction_permits'

function keyFor(farmId: number, permitId: string, seasonYear: number): string {
  return `${farmId}:${seasonYear}:${permitId.trim().toUpperCase()}`
}

function classify(used: number, limit: number): WaterPermitRecord['status'] {
  const pct = (used / Math.max(1, limit)) * 100
  if (pct >= 100)
    return 'exhausted_blocked'
  if (pct >= 95)
    return 'critical_95'
  if (pct >= 80)
    return 'warning_80'
  return 'ok'
}

export function recordWaterAbstraction(input: {
  farmId: number
  permitId: string
  sourceName?: string
  seasonYear?: number
  annualLimitM3: number
  addVolumeM3: number
}): { allowed: boolean, permit: WaterPermitRecord, reason?: string } {
  const cleanPermitId = input.permitId.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 48)
  const seasonYear = Number.isInteger(input.seasonYear) ? Number(input.seasonYear) : new Date().getUTCFullYear()
  const now = new Date().toISOString()

  if (!cleanPermitId || !Number.isFinite(input.addVolumeM3) || input.addVolumeM3 < 0 || !Number.isFinite(input.annualLimitM3) || input.annualLimitM3 <= 0) {
    const rejected: WaterPermitRecord = {
      permitId: cleanPermitId || 'INVALID',
      farmId: input.farmId,
      sourceName: (input.sourceName ?? 'Primary Well').trim(),
      seasonYear,
      annualLimitM3: Number.isFinite(input.annualLimitM3) && input.annualLimitM3 > 0 ? input.annualLimitM3 : 0,
      usedM3: 0,
      utilizationPct: 100,
      status: 'exhausted_blocked',
      updatedAt: now,
    }
    return {
      allowed: false,
      permit: rejected,
      reason: 'Provide a valid permitId, positive finite annualLimitM3, and non-negative finite addVolumeM3.',
    }
  }

  const key = keyFor(input.farmId, cleanPermitId, seasonYear)
  const existing = opsKvGet<WaterPermitRecord>(NS, key)
  const limit = Math.max(1, Number(existing?.annualLimitM3 ?? input.annualLimitM3))
  const addM3 = Number(input.addVolumeM3)
  const currentUsed = existing?.usedM3 ?? 0
  const unroundedProjected = currentUsed + addM3
  const storedProjected = Number(unroundedProjected.toFixed(3))

  if (unroundedProjected > limit || (addM3 > 0 && currentUsed >= limit)) {
    const blocked: WaterPermitRecord = {
      permitId: cleanPermitId,
      farmId: input.farmId,
      sourceName: (existing?.sourceName ?? input.sourceName ?? 'Primary Well').trim(),
      seasonYear,
      annualLimitM3: limit,
      usedM3: currentUsed,
      utilizationPct: Number(((currentUsed / limit) * 100).toFixed(1)),
      status: 'exhausted_blocked',
      updatedAt: now,
    }
    return {
      allowed: false,
      permit: blocked,
      reason: `Requested ${addM3} m^3 would exceed Wasserrechtliche Erlaubnis ceiling (${storedProjected} > ${limit} m^3).`,
    }
  }

  const updated: WaterPermitRecord = {
    permitId: cleanPermitId,
    farmId: input.farmId,
    sourceName: (existing?.sourceName ?? input.sourceName ?? 'Primary Well').trim(),
    seasonYear,
    annualLimitM3: limit,
    usedM3: storedProjected,
    utilizationPct: Number(((storedProjected / limit) * 100).toFixed(1)),
    status: classify(storedProjected, limit),
    updatedAt: now,
  }
  opsKvSet(NS, key, updated, 400 * 86_400)
  return { allowed: true, permit: updated }
}

export function listWaterPermits(farmId: number): WaterPermitRecord[] {
  const prefix = `${farmId}:`
  return opsKvList<WaterPermitRecord>(NS)
    .filter(item => item.key.startsWith(prefix))
    .map(item => item.value)
}
