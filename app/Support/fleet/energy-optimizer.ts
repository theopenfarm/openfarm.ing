/**
 * Agri-PV, Farm Microgrid & Dynamic EPEX SPOT Tariff Load Optimizer.
 *
 * Schedules deferrable farm electrical loads (drone dock fast-charge, grain
 * dryers, irrigation pumps, cold-store pre-cooling, EV tractors) into the lowest
 * net-cost hours combining PV surplus and hourly EPEX SPOT prices while strictly
 * protecting the >= 40% emergency security UPS battery floor.
 */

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
  priority: 'critical' | 'normal' | 'flexible'
}

export interface EnergyOptimizationResult {
  upsReserveFloorPct: number
  upsProtected: boolean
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
  }>
}

export function optimizeFarmEnergySchedule(input: {
  upsBatterySocPct: number
  slots: HourlyEnergySlot[]
  loads: DeferrableFarmLoad[]
}): EnergyOptimizationResult {
  const upsFloor = 40
  const upsProtected = input.upsBatterySocPct >= upsFloor
  const slots = input.slots.length > 0
    ? input.slots
    : Array.from({ length: 24 }, (_, hour) => ({
        hour,
        epexEurMwh: hour >= 11 && hour <= 15 ? 18 : hour >= 18 && hour <= 21 ? 145 : 82,
        pvSurplusKw: hour >= 10 && hour <= 16 ? 25 : 0,
      }))

  const remainingPv = new Map<number, number>(slots.map(s => [s.hour, Math.max(0, s.pvSurplusKw)]))
  const avgPriceEurKwh = slots.reduce((sum, s) => sum + s.epexEurMwh / 1000, 0) / slots.length

  let baselineGridCostEur = 0
  let optimizedGridCostEur = 0
  const schedule: EnergyOptimizationResult['schedule'] = []

  const priorityRank = { critical: 0, normal: 1, flexible: 2 }
  const sortedLoads = [...input.loads].sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority])

  for (const load of sortedLoads) {
    const hoursNeeded = Math.max(1, Math.min(slots.length, Math.round(load.durationHours)))
    const kw = Math.max(0.5, Number(load.powerKw))
    baselineGridCostEur += kw * hoursNeeded * Math.max(0.05, avgPriceEurKwh)

    // When UPS reserve drops below the 40% safety floor, shed flexible/non-critical loads until reserve recovers.
    if (!upsProtected && load.priority !== 'critical') {
      schedule.push({
        loadId: load.loadId,
        name: load.name,
        scheduledHours: [],
        gridKwh: 0,
        pvSelfConsumedKwh: 0,
        estimatedCostEur: 0,
      })
      continue
    }

    // Score each hour by net grid cost after free PV surplus.
    const rankedSlots = [...slots].sort((a, b) => {
      const aGridKw = Math.max(0, kw - (remainingPv.get(a.hour) ?? 0))
      const bGridKw = Math.max(0, kw - (remainingPv.get(b.hour) ?? 0))
      const aCost = aGridKw * (a.epexEurMwh / 1000)
      const bCost = bGridKw * (b.epexEurMwh / 1000)
      return aCost - bCost
    })

    const chosen = rankedSlots.slice(0, hoursNeeded).sort((a, b) => a.hour - b.hour)
    let gridKwh = 0
    let pvUsed = 0
    let cost = 0

    for (const slot of chosen) {
      const availPv = remainingPv.get(slot.hour) ?? 0
      const pvHere = Math.min(kw, availPv)
      const gridHere = Math.max(0, kw - pvHere)
      remainingPv.set(slot.hour, Math.max(0, availPv - pvHere))
      pvUsed += pvHere
      gridKwh += gridHere
      cost += gridHere * (slot.epexEurMwh / 1000)
    }

    optimizedGridCostEur += cost
    schedule.push({
      loadId: load.loadId,
      name: load.name,
      scheduledHours: chosen.map(s => s.hour),
      gridKwh: Number(gridKwh.toFixed(1)),
      pvSelfConsumedKwh: Number(pvUsed.toFixed(1)),
      estimatedCostEur: Number(cost.toFixed(2)),
    })
  }

  const savings = Math.max(0, baselineGridCostEur - optimizedGridCostEur)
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
