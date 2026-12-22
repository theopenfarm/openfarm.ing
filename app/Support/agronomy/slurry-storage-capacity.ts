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
  /** Only a rigid rainproof roof keeps rain out; a floating cover does not, so it is not asked for. */
  hasRigidRainRoof?: boolean
  /** Farms with no own application acreage (landless) must hold 9 months under DueV §12(3). */
  isLandlessHolding: boolean
  /** Tank wall height (cm), which turns the freeboard into lost volume. */
  tankWallHeightCm: number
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
  const invalid = !Number.isFinite(input.monthlySlurryAndWashM3) || input.monthlySlurryAndWashM3 < 0
    || !Number.isFinite(input.openLagoonSurfaceSqm) || input.openLagoonSurfaceSqm < 0
    || !Number.isFinite(input.monthlyRainfallMm) || input.monthlyRainfallMm < 0
    || !Number.isFinite(input.totalTankCapacityM3) || input.totalTankCapacityM3 < 0
    || !Number.isFinite(input.freeboardCm) || input.freeboardCm < 0
    || !Number.isFinite(input.livestockDensityGvPerHa) || input.livestockDensityGvPerHa < 0
    || !Number.isFinite(input.tankWallHeightCm) || input.tankWallHeightCm < 100
    || typeof input.isLandlessHolding !== 'boolean'

  if (invalid) {
    return {
      holdingName: input.holdingName,
      requiredMonthsDueV: 9,
      monthlyInflowM3: 0,
      usableCapacityM3: 0,
      actualStorageMonths: 0,
      deficitM3: 1,
      dueVCompliant: false,
      freeboardSafe: false,
      recommendations: ['Non-finite or negative slurry storage telemetry; DueV §12 compliance check failed closed.'],
    }
  }

  const requiredMonthsDueV: 6 | 9 = (input.livestockDensityGvPerHa > 3.0 || input.isLandlessHolding) ? 9 : 6

  // Only a rigid rainproof roof excludes precipitation; floating covers still collect rain on top/perimeter
  const rainM3PerMonth = input.hasRigidRainRoof
    ? 0
    : (input.openLagoonSurfaceSqm * (input.monthlyRainfallMm / 1000))
  const monthlyInflow = input.monthlySlurryAndWashM3 + rainM3PerMonth
  const monthlyInflowM3 = Number(monthlyInflow.toFixed(1))

  // Account for actual statutory 20 cm freeboard deduction (relative to tank wall height, minimum 5%)
  const freeboardSafe = input.freeboardCm >= 20
  const freeboardFraction = Math.min(1, Math.max(0.05, Math.max(20, input.freeboardCm) / input.tankWallHeightCm))
  const usableCapacity = input.totalTankCapacityM3 * (1 - freeboardFraction)
  const usableCapacityM3 = Number(usableCapacity.toFixed(1))
  const actualStorageMonths = monthlyInflow > 0
    ? Number((usableCapacity / monthlyInflow).toFixed(2))
    : 12
  const deficit = Math.max(0, monthlyInflow * requiredMonthsDueV - usableCapacity)
  const deficitM3 = Number(deficit.toFixed(1))
  const dueVCompliant = deficit === 0 && freeboardSafe

  if (deficit > 0) {
    recommendations.push(`DueV §12 storage shortfall of ${deficitM3} m^3 (${actualStorageMonths} months vs. statutory ${requiredMonthsDueV} months); contract external biogas/neighbor storage or build additional tankage.`)
  }
  if (!freeboardSafe) {
    recommendations.push(`Tank freeboard ${input.freeboardCm} cm is below the mandatory 20 cm overflow safety margin.`)
  }
  if (!input.hasRigidRainRoof && input.openLagoonSurfaceSqm > 0) {
    recommendations.push(`Installing a rigid rainproof roof (not just a floating cover) eliminates ${rainM3PerMonth.toFixed(1)} m^3/month of rainwater dilution and cuts NH3 emissions.`)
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
