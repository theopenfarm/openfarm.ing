/**
 * Multi-Drone Swarm Battery-Swap Staging, Charge-Bay Sizing & Mission Throughput Planner.
 */

export interface BatterySwapPlannerInput {
  activeDroneCount: number
  flightTimeMinutes: number
  swapOverheadMinutes: number
  coolDownMinutesBeforeCharge?: number
  chargeTimeMinutes: number
  packCapacityWh: number
  hectaresPerSortie: number
  availablePacksTotal: number
  availableChargerKw: number
}

export interface BatterySwapPlannerEvaluation {
  minPacksForContinuousOps: number
  packsSufficient: boolean
  requiredChargerKw: number
  chargerPowerSufficient: boolean
  continuousSortiesPerHour: number
  continuousHectaresPerHour: number
  bottleneck: 'none' | 'battery_pack_shortage' | 'charger_power_shortage' | 'both_short'
  guidance: string
}

export function evaluateBatterySwapPlan(input: BatterySwapPlannerInput): BatterySwapPlannerEvaluation {
  const drones = Number.isFinite(input.activeDroneCount) ? Math.max(1, Math.round(input.activeDroneCount)) : 1
  const flightMin = Number.isFinite(input.flightTimeMinutes) ? Math.max(5, input.flightTimeMinutes) : 20
  const swapMin = Number.isFinite(input.swapOverheadMinutes) ? Math.max(1, input.swapOverheadMinutes) : 4
  const coolMin = Number.isFinite(input.coolDownMinutesBeforeCharge) ? Math.max(5, input.coolDownMinutesBeforeCharge!) : 15
  const chargeMin = Number.isFinite(input.chargeTimeMinutes) ? Math.max(10, input.chargeTimeMinutes) : 40
  const packWh = Number.isFinite(input.packCapacityWh) && input.packCapacityWh > 0 ? input.packCapacityWh : 980
  const haPerSortie = Number.isFinite(input.hectaresPerSortie) && input.hectaresPerSortie > 0 ? input.hectaresPerSortie : 0
  const availPacks = Number.isFinite(input.availablePacksTotal) && input.availablePacksTotal > 0 ? input.availablePacksTotal : 0
  const availKw = Number.isFinite(input.availableChargerKw) && input.availableChargerKw > 0 ? input.availableChargerKw : 0

  const sortieCycleMin = flightMin + swapMin
  const packTurnaroundMin = flightMin + swapMin + coolMin + chargeMin
  const packsPerDrone = Math.ceil(packTurnaroundMin / sortieCycleMin)
  const minPacksForContinuousOps = drones * packsPerDrone

  // Average continuous charge power (kW) accounting for 88% charger efficiency
  const sortiesPerHourAllDrones = (60 / sortieCycleMin) * drones
  const requiredChargerKw = Number((((sortiesPerHourAllDrones * packWh) / 1000) / 0.88).toFixed(2))

  const packsSufficient = availPacks >= minPacksForContinuousOps
  const chargerPowerSufficient = availKw >= requiredChargerKw

  // Zero packs or zero charger power yields zero continuous throughput (never a phantom 20% floor!)
  const packScale = packsSufficient ? 1 : (availPacks <= 0 ? 0 : Math.min(1, availPacks / minPacksForContinuousOps))
  const powerScale = chargerPowerSufficient ? 1 : (availKw <= 0 ? 0 : Math.min(1, availKw / Math.max(0.1, requiredChargerKw)))
  const effScale = Math.min(packScale, powerScale)

  const continuousSortiesPerHour = Number((sortiesPerHourAllDrones * effScale).toFixed(1))
  const continuousHectaresPerHour = Number((continuousSortiesPerHour * haPerSortie).toFixed(1))

  let bottleneck: BatterySwapPlannerEvaluation['bottleneck'] = 'none'
  if (!packsSufficient && !chargerPowerSufficient) bottleneck = 'both_short'
  else if (!packsSufficient) bottleneck = 'battery_pack_shortage'
  else if (!chargerPowerSufficient) bottleneck = 'charger_power_shortage'

  const guidance = bottleneck === 'none'
    ? `Staging supports continuous ${continuousHectaresPerHour} ha/h across ${drones} drone(s) with ${coolMin} min LiPo cool-down.`
    : `Throughput capped (${continuousHectaresPerHour} ha/h) due to ${bottleneck}: need ${minPacksForContinuousOps} packs and ${requiredChargerKw} kW charge capacity.`

  return {
    minPacksForContinuousOps,
    packsSufficient,
    requiredChargerKw,
    chargerPowerSufficient,
    continuousSortiesPerHour,
    continuousHectaresPerHour,
    bottleneck,
    guidance,
  }
}
