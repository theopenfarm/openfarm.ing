import { opsKvGet, opsKvList, opsKvSet, opsKvTransaction } from '../sqlite-kv'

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
  const pct = (used / limit) * 100
  if (pct >= 100)
    return 'exhausted_blocked'
  if (pct >= 95)
    return 'critical_95'
  if (pct >= 80)
    return 'warning_80'
  return 'ok'
}

interface PermitScope {
  farmId: number
  permitId: string
  seasonYear: number
}

function identity(input: PermitScope) {
  if (typeof input.permitId !== 'string' || !/^[a-z0-9._-]{1,48}$/i.test(input.permitId.trim())
    || !Number.isSafeInteger(input.seasonYear) || input.seasonYear < 1900 || input.seasonYear > 9999
    || !Number.isSafeInteger(input.farmId) || input.farmId <= 0)
    throw new RangeError('Supply a valid permit identifier, holding and four-digit season year.')
  return keyFor(input.farmId, input.permitId, input.seasonYear)
}

// Integer millilitres prevent repeated rounding of small pump readings.
function millilitres(volume: number) {
  const units = Math.round(volume * 1e6)
  if (!Number.isSafeInteger(units) || units < 0 || units / 1e6 !== volume)
    throw new RangeError('Supply non-negative cubic metres to millilitre precision.')
  return units
}

export function registerWaterPermit(input: PermitScope & { sourceName: string, annualLimitM3: number, amend?: boolean }): WaterPermitRecord {
  const key = identity(input)
  const limit = millilitres(input.annualLimitM3)
  if (!limit || typeof input.sourceName !== 'string' || !input.sourceName.trim())
    throw new RangeError('Supply a source and positive authorised limit.')
  return opsKvTransaction(() => {
    const existing = opsKvGet<WaterPermitRecord>(NS, key, Date.now(), true)
    if (Boolean(existing) !== Boolean(input.amend))
      throw new RangeError(existing ? 'Permit exists. Submit an explicit amendment.' : 'Permit does not exist.')
    const usedM3 = existing?.usedM3 ?? 0
    if (millilitres(usedM3) > limit)
      throw new RangeError('Limit is below recorded usage.')
    const permit = {
      permitId: input.permitId.trim().toUpperCase(), farmId: input.farmId, sourceName: input.sourceName.trim(),
      seasonYear: input.seasonYear, annualLimitM3: input.annualLimitM3, usedM3,
      utilizationPct: usedM3 / input.annualLimitM3 * 100, status: classify(usedM3, input.annualLimitM3),
      updatedAt: new Date().toISOString(),
    }
    opsKvSet(NS, key, permit)
    return permit
  })
}

export function recordWaterAbstraction(input: PermitScope & { eventId: string, addVolumeM3: number }): { allowed: boolean, permit: WaterPermitRecord, reason?: string } {
  const key = identity(input)
  const draw = millilitres(input.addVolumeM3)
  if (!draw || typeof input.eventId !== 'string' || !input.eventId.trim() || input.eventId.length > 128)
    throw new RangeError('Supply a unique meter event and positive withdrawal.')
  const eventKey = `${key}:${input.eventId.trim()}`
  return opsKvTransaction(() => {
    const prior = opsKvGet<{ draw: number, permit: WaterPermitRecord }>('water_meter_events', eventKey, Date.now(), true)
    if (prior) {
      if (prior.draw !== draw)
        throw new RangeError('Meter event already recorded for a different volume.')
      return { allowed: true, permit: prior.permit }
    }
    const existing = opsKvGet<WaterPermitRecord>(NS, key, Date.now(), true)
    if (!existing)
      throw new RangeError('Register the permit for this season first.')
    const used = millilitres(existing.usedM3) + draw
    const limit = millilitres(existing.annualLimitM3)
    if (used > limit)
      return { allowed: false, permit: existing, reason: 'Withdrawal exceeds the remaining seasonal quota.' }
    const permit = {
      ...existing, usedM3: used / 1e6, utilizationPct: used / limit * 100,
      status: classify(used, limit), updatedAt: new Date().toISOString(),
    }
    opsKvSet(NS, key, permit)
    opsKvSet('water_meter_events', eventKey, { draw, permit })
    return { allowed: true, permit }
  })
}

export function listWaterPermits(farmId: number): WaterPermitRecord[] {
  const prefix = `${farmId}:`
  return opsKvList<WaterPermitRecord>(NS)
    .filter(item => item.key.startsWith(prefix))
    .map(item => item.value)
}
