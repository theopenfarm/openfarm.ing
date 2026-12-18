/**
 * German DueV §12 Statutory 6-to-9-Month Slurry & Biogas Digestate
 * Storage Capacity, Rainwater Catchment & Freeboard Margin Planner.
 */

export interface SlurryStorageCapacityInput {
  holdingName: string
  monthlySlurryAndWashM3: number
  openLagoonSurfaceSqm: number
  monthlyRainfallMm: number
  totalTankCapacityM3: number
  freeboardCm: number
  livestockDensityGvPerHa: number
  hasFloatingCover: boolean
}

export interface SlurryStorageCapacityResult {
  holdingName: string
  requiredMonthsDueV: 6 | 9
  monthlyInflowM3: number
  usableCapacityM3: number
  actualStorageMonths: number
  deficitM3: number
  dueVCompliant: boolean
  freeboardSafe: boolean
  recommendations: string[]
}

export function evaluateSlurryStorageCapacity(input: SlurryStorageCapacityInput): SlurryStorageCapacityResult {
  const recommendations: string[] = []
  const requiredMonthsDueV: 6 | 9 = input.livestockDensityGvPerHa > 3.0 ? 9 : 6

  // Open lagoons collect precipitation unless covered
  const rainM3PerMonth = input.hasFloatingCover
    ? 0
    : (input.openLagoonSurfaceSqm * (input.monthlyRainfallMm / 1000))
  const monthlyInflowM3 = Number((input.monthlySlurryAndWashM3 + rainM3PerMonth).toFixed(1))

  // Reserve 5% volume when freeboard < 20 cm to prevent overflow
  const freeboardSafe = input.freeboardCm >= 20
  const usableCapacityM3 = Number((input.totalTankCapacityM3 * 0.95).toFixed(1))
  const requiredVolumeM3 = monthlyInflowM3 * requiredMonthsDueV
  const actualStorageMonths = monthlyInflowM3 > 0
    ? Number((usableCapacityM3 / monthlyInflowM3).toFixed(2))
    : 12
  const deficitM3 = Number(Math.max(0, requiredVolumeM3 - usableCapacityM3).toFixed(1))
  const dueVCompliant = deficitM3 <= 0 && freeboardSafe

  if (deficitM3 > 0) {
    recommendations.push(`DueV §12 storage shortfall of ${deficitM3} m^3 (${actualStorageMonths} months vs. statutory ${requiredMonthsDueV} months); contract external biogas/neighbor storage or build additional tankage.`)
  }
  if (!freeboardSafe) {
    recommendations.push(`Tank freeboard ${input.freeboardCm} cm is below the mandatory 20 cm overflow safety margin.`)
  }
  if (!input.hasFloatingCover && input.openLagoonSurfaceSqm > 0) {
    recommendations.push(`Installing a rainproof tent/floating cover eliminates ${rainM3PerMonth.toFixed(1)} m^3/month of rainwater dilution and cuts NH3 emissions.`)
  }
  if (dueVCompliant) {
    recommendations.push(`Storage capacity satisfies DueV §12 (${actualStorageMonths} months >= ${requiredMonthsDueV} months, ${input.freeboardCm} cm freeboard).`)
  }

  return {
    holdingName: input.holdingName,
    requiredMonthsDueV,
    monthlyInflowM3,
    usableCapacityM3,
    actualStorageMonths,
    deficitM3,
    dueVCompliant,
    freeboardSafe,
    recommendations,
  }
}
