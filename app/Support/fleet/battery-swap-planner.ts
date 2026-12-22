/**
 * Multi-Drone Swarm Battery-Swap Staging, Charge-Bay Sizing & Mission Throughput Planner.
 */

import { AssessmentRefusal } from '../assessment-refusal'
import { isBelow, roundDown, roundUp } from '../limits'

export interface BatterySwapPlannerInput {
  activeDroneCount: number
  flightTimeMinutes: number
  swapOverheadMinutes: number
  coolDownMinutesBeforeCharge: number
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
  const {
    activeDroneCount: drones,
    flightTimeMinutes: flightMin,
    swapOverheadMinutes: swapMin,
    coolDownMinutesBeforeCharge: coolMin,
    chargeTimeMinutes: chargeMin,
    packCapacityWh: packWh,
    hectaresPerSortie: haPerSortie,
    availablePacksTotal: availPacks,
    availableChargerKw: availKw,
  } = input
  const readable = [swapMin, coolMin, haPerSortie, availPacks, availKw].every(v => Number.isFinite(v) && v >= 0)
    && [flightMin, chargeMin, packWh].every(v => Number.isFinite(v) && v > 0)
    && Number.isInteger(drones) && drones >= 1
  if (!readable)
    throw new AssessmentRefusal('A battery plan needs the number of drones, every time, the pack size, the packs at hand and the charger power.')

  const sortieCycleMin = flightMin + swapMin
  const packTurnaroundMin = flightMin + swapMin + coolMin + chargeMin
  const packsPerDrone = Math.ceil(packTurnaroundMin / sortieCycleMin)
  const minPacksForContinuousOps = drones * packsPerDrone

  // Average continuous charge power (kW) accounting for 88% charger efficiency
  const sortiesPerHourAllDrones = (60 / sortieCycleMin) * drones
  const chargerKw = ((sortiesPerHourAllDrones * packWh) / 1000) / 0.88
  const requiredChargerKw = roundUp(chargerKw, 2)

  const packsSufficient = availPacks >= minPacksForContinuousOps
  const chargerPowerSufficient = !isBelow(availKw, chargerKw)

  // Zero packs or zero charger power yields zero continuous throughput (never a phantom 20% floor!)
  const packScale = packsSufficient ? 1 : availPacks / minPacksForContinuousOps
  const powerScale = chargerPowerSufficient ? 1 : availKw / chargerKw
  const effScale = Math.min(packScale, powerScale)

  const sortiesPerHour = sortiesPerHourAllDrones * effScale
  const continuousSortiesPerHour = roundDown(sortiesPerHour, 1)
  const continuousHectaresPerHour = roundDown(sortiesPerHour * haPerSortie, 1)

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
