/**
 * Agri-PV, Farm Microgrid & Dynamic EPEX SPOT Tariff Load Optimizer.
 *
 * Schedules deferrable farm electrical loads (drone dock fast-charge, grain
 * dryers, irrigation pumps, cold-store pre-cooling, EV tractors) into the lowest
 * net-cost hours combining PV surplus and hourly EPEX SPOT prices while strictly
 * protecting the >= 40% emergency security UPS battery floor.
 */

import { AssessmentRefusal } from '../assessment-refusal'

export const FARM_LOAD_PRIORITIES = ['critical', 'normal', 'flexible'] as const

export interface HourlyEnergySlot {
  hour: number // 0..23
  epexEurMwh: number // can be negative during midday solar surplus
  pvSurplusKw: number
}

export interface DeferrableFarmLoad {
  loadId: string
  name: string
  powerKw: number
  durationHours: number
  priority: typeof FARM_LOAD_PRIORITIES[number]
}

export interface EnergyOptimizationResult {
  upsReserveFloorPct: number
  upsProtected: boolean
  /** What the scheduled loads would cost started at the window's first hour. */
  baselineGridCostEur: number
  optimizedGridCostEur: number
  estimatedDailySavingsEur: number
  savingsPercent: number
  schedule: Array<{
    loadId: string
    name: string
    scheduledHours: number[]
    gridKwh: number
    pvSelfConsumedKwh: number
    estimatedCostEur: number
    /** Why the load was not scheduled, when it was not. */
    unscheduledReason?: 'ups_reserve' | 'longer_than_window'
  }>
}

interface Slot { idx: number, hour: number, epexEurMwh: number, pvSurplusKw: number }

/**
 * Run a load through `slots` in the order given, a full hour in each until the
 * last, which takes only the part of an hour left. Solar surplus is used first
 * and taken from `pvKwh`, so loads after it see what remains.
 */
function runLoad(kw: number, durationHours: number, slots: Slot[], pvKwh: Map<number, number>) {
  let remaining = durationHours
  let gridKwh = 0
  let pvUsed = 0
  let cost = 0
  const used: Slot[] = []
  for (const slot of slots) {
    if (remaining <= 1e-9)
      break
    const share = Math.min(1, remaining)
    const energy = kw * share
    const available = pvKwh.get(slot.idx) ?? 0
    const pvHere = Math.min(energy, available)
    pvKwh.set(slot.idx, available - pvHere)
    pvUsed += pvHere
    gridKwh += energy - pvHere
    cost += (energy - pvHere) * (slot.epexEurMwh / 1000)
    used.push(slot)
    remaining -= share
  }
  return { gridKwh, pvUsed, cost, used }
}

/**
 * Schedule deferrable loads into the cheapest hours of the price window given.
 * Savings are measured against the same loads started at the window's first
 * hour, at the same prices: there is no saving from a price that was not paid.
 */
export function optimizeFarmEnergySchedule(input: {
  upsBatterySocPct: number
  slots: HourlyEnergySlot[]
  loads: DeferrableFarmLoad[]
}): EnergyOptimizationResult {
  const upsFloor = 40
  const upsSoc = Number.isFinite(input.upsBatterySocPct) ? input.upsBatterySocPct : 0
  const upsProtected = upsSoc >= upsFloor
  // One unreadable hour or load is refused, not left out: the rest would look like the whole plan.
  if (input.slots.some(s => ![s?.hour, s?.epexEurMwh, s?.pvSurplusKw].every(Number.isFinite)))
    throw new AssessmentRefusal('Every slot needs its hour, price and solar surplus.')
  if (input.loads.some(l => !(l?.powerKw > 0) || !(l.durationHours > 0) || !Number.isFinite(l.powerKw * l.durationHours) || !FARM_LOAD_PRIORITIES.includes(l.priority)))
    throw new AssessmentRefusal(`Every load needs its power, its hours and a priority of ${FARM_LOAD_PRIORITIES.join(', ')}.`)
  const slots: Slot[] = input.slots
    .map((s, idx) => ({ idx, hour: s.hour, epexEurMwh: s.epexEurMwh, pvSurplusKw: Math.max(0, s.pvSurplusKw) }))
  if (slots.length === 0)
    throw new AssessmentRefusal('Supply the hourly prices and solar surplus to schedule against.')

  const optimisedPv = new Map<number, number>(slots.map(s => [s.idx, s.pvSurplusKw]))
  const baselinePv = new Map<number, number>(slots.map(s => [s.idx, s.pvSurplusKw]))

  let baselineGridCostEur = 0
  let optimizedGridCostEur = 0
  const schedule: EnergyOptimizationResult['schedule'] = []

  const priorityRank: Record<string, number> = { critical: 0, normal: 1, flexible: 2 }
  const sortedLoads = [...input.loads].sort((a, b) => priorityRank[a.priority]! - priorityRank[b.priority]!)

  for (const load of sortedLoads) {
    const kw = load.powerKw
    const slotsNeeded = Math.ceil(load.durationHours - 1e-9)
    const unscheduled = (reason: 'ups_reserve' | 'longer_than_window') => schedule.push({
      loadId: load.loadId,
      name: load.name,
      scheduledHours: [],
      gridKwh: 0,
      pvSelfConsumedKwh: 0,
      estimatedCostEur: 0,
      unscheduledReason: reason,
    })

    // Below the 40% UPS floor, non-critical loads are shed until the reserve recovers.
    // A shed load is not a tariff saving, so it counts on neither side.
    if (!upsProtected && load.priority !== 'critical') {
      unscheduled('ups_reserve')
      continue
    }
    if (slotsNeeded > slots.length) {
      unscheduled('longer_than_window')
      continue
    }

    // Started at once: the first hours of the window, in order.
    baselineGridCostEur += runLoad(kw, load.durationHours, slots.slice(0, slotsNeeded), baselinePv).cost

    // Scheduled: the cheapest hours after solar surplus. A part hour goes in the dearest of them.
    const ranked = [...slots].sort((a, b) => {
      const aCost = Math.max(0, kw - (optimisedPv.get(a.idx) ?? 0)) * (a.epexEurMwh / 1000)
      const bCost = Math.max(0, kw - (optimisedPv.get(b.idx) ?? 0)) * (b.epexEurMwh / 1000)
      return aCost - bCost || a.idx - b.idx
    })
    const run = runLoad(kw, load.durationHours, ranked.slice(0, slotsNeeded), optimisedPv)
    optimizedGridCostEur += run.cost
    schedule.push({
      loadId: load.loadId,
      name: load.name,
      scheduledHours: [...run.used].sort((a, b) => a.idx - b.idx).map(s => s.hour),
      gridKwh: Number(run.gridKwh.toFixed(1)),
      pvSelfConsumedKwh: Number(run.pvUsed.toFixed(1)),
      estimatedCostEur: Number(run.cost.toFixed(2)),
    })
  }

  const savings = baselineGridCostEur - optimizedGridCostEur
  return {
    upsReserveFloorPct: upsFloor,
    upsProtected,
    baselineGridCostEur: Number(baselineGridCostEur.toFixed(2)),
    optimizedGridCostEur: Number(optimizedGridCostEur.toFixed(2)),
    estimatedDailySavingsEur: Number(savings.toFixed(2)),
    savingsPercent: baselineGridCostEur > 0 ? Number(((savings / baselineGridCostEur) * 100).toFixed(1)) : 0,
    schedule,
  }
}
