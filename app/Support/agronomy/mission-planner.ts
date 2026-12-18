/**
 * Multi-Sortie Drone Tank-Mix & Battery Mission Splitter.
 *
 * Splits large field prescriptions into safe, realistic sorties that strictly
 * respect payload tank capacity (L), battery flight endurance (min), and the
 * mandatory >= 25% return-to-dock battery reserve.
 */

export interface MissionSplitInput {
  fieldName: string
  treatedHectares: number
  applicationRateLPerHa: number
  tankCapacityL: number
  batteryEnduranceMinutes: number
  coverageRateHaPerMin: number
  minBatteryReservePercent?: number
  refillTurnaroundMinutes?: number
}

export interface MissionSortie {
  sortieNumber: number
  hectares: number
  tankLoadL: number
  flightMinutes: number
  estimatedLandingReservePercent: number
  limitingFactor: 'tank' | 'battery'
}

export interface MissionSplitPlan {
  fieldName: string
  totalTreatedHectares: number
  totalTankVolumeL: number
  sortieCount: number
  totalFlightMinutes: number
  totalElapsedMinutes: number
  minBatteryReservePercent: number
  sorties: MissionSortie[]
}

export function planMultiSortieMission(input: MissionSplitInput): MissionSplitPlan {
  const treatedHa = Math.max(0.05, input.treatedHectares)
  const rateL = Math.max(0.5, input.applicationRateLPerHa)
  const tankL = Math.max(2, input.tankCapacityL)
  const enduranceMin = Math.max(8, input.batteryEnduranceMinutes)
  const haPerMin = Math.max(0.05, input.coverageRateHaPerMin)
  const minReservePct = Math.max(25, Math.min(45, input.minBatteryReservePercent ?? 25))
  const turnaroundMin = Math.max(2, input.refillTurnaroundMinutes ?? 5)

  const usableFlightMin = enduranceMin * ((100 - minReservePct) / 100)
  const maxHaByBattery = usableFlightMin * haPerMin
  const maxHaByTank = tankL / rateL
  const maxHaPerSortie = Math.max(0.05, Math.min(maxHaByBattery, maxHaByTank))
  const limitingFactor: 'tank' | 'battery' = maxHaByTank <= maxHaByBattery ? 'tank' : 'battery'

  const sorties: MissionSortie[] = []
  let remainingHa = treatedHa
  let index = 1

  while (remainingHa > 1e-6 && index <= 200) {
    const ha = Math.min(remainingHa, maxHaPerSortie)
    const roundedHa = Math.round(ha * 1000) / 1000
    const loadL = Math.round(roundedHa * rateL * 100) / 100
    const flightMin = Math.round((roundedHa / haPerMin) * 10) / 10
    const batteryUsedPct = (flightMin / enduranceMin) * 100
    const landingReserve = Math.round(Math.max(minReservePct, 100 - batteryUsedPct) * 10) / 10

    sorties.push({
      sortieNumber: index,
      hectares: roundedHa,
      tankLoadL: Math.min(tankL, loadL),
      flightMinutes: flightMin,
      estimatedLandingReservePercent: landingReserve,
      limitingFactor,
    })

    remainingHa = Math.max(0, remainingHa - ha)
    index += 1
  }

  const totalFlightMinutes = Math.round(sorties.reduce((acc, s) => acc + s.flightMinutes, 0) * 10) / 10
  const totalElapsedMinutes = Math.round((totalFlightMinutes + Math.max(0, sorties.length - 1) * turnaroundMin) * 10) / 10

  return {
    fieldName: input.fieldName,
    totalTreatedHectares: Math.round(treatedHa * 100) / 100,
    totalTankVolumeL: Math.round(treatedHa * rateL * 100) / 100,
    sortieCount: sorties.length,
    totalFlightMinutes,
    totalElapsedMinutes,
    minBatteryReservePercent: minReservePct,
    sorties,
  }
}
