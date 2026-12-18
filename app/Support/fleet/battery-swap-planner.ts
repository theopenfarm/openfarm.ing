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
  const drones = Math.max(1, Math.round(input.activeDroneCount))
  const flightMin = Math.max(5, input.flightTimeMinutes)
  const swapMin = Math.max(1, input.swapOverheadMinutes)
  // Mandatory thermal cool-down (15 min) before fast charging protects LiPo cells from thermal runaway
  const coolMin = Math.max(5, input.coolDownMinutesBeforeCharge ?? 15)
  const chargeMin = Math.max(10, input.chargeTimeMinutes)

  const sortieCycleMin = flightMin + swapMin
  const packTurnaroundMin = flightMin + swapMin + coolMin + chargeMin
  const packsPerDrone = Math.ceil(packTurnaroundMin / sortieCycleMin)
  const minPacksForContinuousOps = drones * packsPerDrone

  // Average continuous charge power (kW) accounting for 88% charger efficiency
  const sortiesPerHourAllDrones = (60 / sortieCycleMin) * drones
  const requiredChargerKw = Number((((sortiesPerHourAllDrones * input.packCapacityWh) / 1000) / 0.88).toFixed(2))

  const packsSufficient = input.availablePacksTotal >= minPacksForContinuousOps
  const chargerPowerSufficient = input.availableChargerKw >= requiredChargerKw

  const packScale = packsSufficient ? 1 : Math.max(0.2, input.availablePacksTotal / minPacksForContinuousOps)
  const powerScale = chargerPowerSufficient ? 1 : Math.max(0.2, input.availableChargerKw / Math.max(0.1, requiredChargerKw))
  const effScale = Math.min(packScale, powerScale)

  const continuousSortiesPerHour = Number((sortiesPerHourAllDrones * effScale).toFixed(1))
  const continuousHectaresPerHour = Number((continuousSortiesPerHour * Math.max(0.5, input.hectaresPerSortie)).toFixed(1))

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
