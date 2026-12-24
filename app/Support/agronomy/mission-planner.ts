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
  /** Ground time between two sorties; 5 minutes when not given. */
  refillTurnaroundMinutes?: number
  /** The flight back to the dock at the end of each sortie. It comes out of the battery, so it is never assumed. */
  returnMinutes: number
  /** The flight out to the field at the start of each sortie; as long as the flight back when not given. */
  outboundMinutes?: number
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
  requestedHectares: number
  requestedVolumeL: number
  unplannedVolumeL: number
  outboundMinutes: number
  returnMinutes: number
  refillTurnaroundMinutes: number
  totalTreatedHectares: number
  totalTankVolumeL: number
  sortieCount: number
  totalFlightMinutes: number
  totalElapsedMinutes: number
  minBatteryReservePercent: number
  sortiesTruncated?: boolean
  unplannedHectares?: number
  sorties: MissionSortie[]
}

export function planMultiSortieMission(input: MissionSplitInput): MissionSplitPlan {
  const { treatedHectares, applicationRateLPerHa: rate, tankCapacityL: tank,
    batteryEnduranceMinutes: endurance, coverageRateHaPerMin: coverage,
    refillTurnaroundMinutes: turnaround = 5, returnMinutes, outboundMinutes = returnMinutes } = input
  const transitMinutes = outboundMinutes + returnMinutes
  const reserve = Math.max(25, input.minBatteryReservePercent ?? 25)
  if (![treatedHectares, rate, tank, endurance, coverage, treatedHectares * rate, returnMinutes, outboundMinutes].every(v => Number.isFinite(v) && v > 0)
    || !Number.isFinite(turnaround) || turnaround < 0 || !Number.isFinite(reserve) || reserve >= 100)
    throw new RangeError('Supply positive finite hardware limits, area, rate and flight times out and back, and a reserve below 100%.')
  const batteryArea = (endurance * (1 - reserve / 100) - transitMinutes) * coverage
  const tankArea = tank / rate
  const capacity = Math.min(batteryArea, tankArea)
  if (!(capacity > 0) || !Number.isFinite(capacity))
    throw new RangeError('No application time remains after the flights out and back and the battery reserve.')

  const sorties: MissionSortie[] = []
  // Floating-point remainders below this are rounding, not area: an exact multiple of the
  // sortie capacity must not grow an extra sortie of 1e-15 ha.
  const epsilon = treatedHectares * 1e-9
  let remaining = treatedHectares
  for (let index = 0; index < 200 && remaining > epsilon; index++) {
    const hectares = remaining - capacity <= epsilon ? remaining : capacity
    remaining -= hectares
    const flightMinutes = hectares / coverage + transitMinutes
    sorties.push({
      sortieNumber: index + 1,
      hectares,
      tankLoadL: hectares * rate,
      flightMinutes,
      estimatedLandingReservePercent: Number((100 * (1 - flightMinutes / endurance)).toFixed(10)),
      limitingFactor: tankArea <= batteryArea ? 'tank' : 'battery',
    })
  }
  const totalFlightMinutes = sorties.reduce((sum, s) => sum + s.flightMinutes, 0)
  // Truncated plans fly only full loads, so what is left is the request less those loads.
  const unplannedHectares = remaining > epsilon ? treatedHectares - sorties.length * capacity : 0
  const totalTreatedHectares = treatedHectares - unplannedHectares
  return {
    fieldName: input.fieldName,
    requestedHectares: treatedHectares,
    requestedVolumeL: treatedHectares * rate,
    outboundMinutes,
    returnMinutes,
    refillTurnaroundMinutes: turnaround,
    totalTreatedHectares,
    totalTankVolumeL: totalTreatedHectares * rate,
    sortieCount: sorties.length,
    totalFlightMinutes,
    totalElapsedMinutes: totalFlightMinutes + Math.max(0, sorties.length - 1) * turnaround,
    minBatteryReservePercent: reserve,
    sortiesTruncated: unplannedHectares > 0,
    unplannedHectares,
    unplannedVolumeL: unplannedHectares * rate,
    sorties,
  }
}
