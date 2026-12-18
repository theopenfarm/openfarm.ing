/**
 * Seasonal Harvest-Crew MiLoG Minimum Wage, Piece-Rate Floor &
 * ArbStV / SvEV Housing Compliance Auditor.
 */

export interface SeasonalCrewInput {
  crewLabel: string
  workerCount: number
  hoursWorkedPerWorker: number
  grossPayPerWorkerEur: number
  monthlyHousingDeductionEur: number
  bunkroomTotalSqm: number
  toiletCount: number
  statutoryMinWageEur?: number
  maxMonthlyHousingDeductionEur?: number
}

export interface SeasonalCrewResult {
  crewLabel: string
  compliant: boolean
  effectiveHourlyWageEur: number
  statutoryMinWageEur: number
  wageCompliant: boolean
  housingDeductionCompliant: boolean
  sqmPerWorker: number
  arbStvSpaceCompliant: boolean
  sanitaryCompliant: boolean
  violations: string[]
  recommendations: string[]
}

export function evaluateSeasonalCrewCompliance(input: SeasonalCrewInput): SeasonalCrewResult {
  const statutoryMinWageEur = input.statutoryMinWageEur ?? 12.82
  const maxHousingDeduction = input.maxMonthlyHousingDeductionEur ?? 278 // SvEV benchmark
  const effectiveHourlyWageEur = input.hoursWorkedPerWorker > 0
    ? Number((input.grossPayPerWorkerEur / input.hoursWorkedPerWorker).toFixed(2))
    : 0
  const sqmPerWorker = input.workerCount > 0
    ? Number((input.bunkroomTotalSqm / input.workerCount).toFixed(2))
    : 0

  const wageCompliant = effectiveHourlyWageEur >= statutoryMinWageEur
  const housingDeductionCompliant = input.monthlyHousingDeductionEur <= maxHousingDeduction
  // German ASR A4.4 / ArbStV guideline: minimum 6.0 m^2 sleeping area per worker
  const arbStvSpaceCompliant = sqmPerWorker >= 6.0
  // Minimum 1 toilet per 8 seasonal workers
  const requiredToilets = Math.max(1, Math.ceil(input.workerCount / 8))
  const sanitaryCompliant = input.toiletCount >= requiredToilets

  const violations: string[] = []
  const recommendations: string[] = []

  if (!wageCompliant) {
    violations.push(`Effective hourly pay EUR ${effectiveHourlyWageEur}/h is below MiLoG floor EUR ${statutoryMinWageEur}/h.`)
    recommendations.push('Top up piece-rate payroll immediately so every worker meets or exceeds the statutory MiLoG floor.')
  }
  if (!housingDeductionCompliant) {
    violations.push(`Monthly housing deduction EUR ${input.monthlyHousingDeductionEur} exceeds SvEV cap EUR ${maxHousingDeduction}.`)
    recommendations.push('Cap accommodation payroll deductions at the current SvEV statutory value.')
  }
  if (!arbStvSpaceCompliant) {
    violations.push(`Bunkroom area ${sqmPerWorker} m^2/worker is below the 6.0 m^2/worker ArbStV/ASR A4.4 minimum.`)
    recommendations.push('Reduce room occupancy or allocate additional approved seasonal quarters.')
  }
  if (!sanitaryCompliant) {
    violations.push(`Sanitary ratio insufficient (${input.toiletCount} toilets for ${input.workerCount} workers; need >= ${requiredToilets}).`)
    recommendations.push(`Provide at least ${requiredToilets} sanitary units for ${input.workerCount} seasonal workers.`)
  }

  return {
    crewLabel: input.crewLabel,
    compliant: violations.length === 0,
    effectiveHourlyWageEur,
    statutoryMinWageEur,
    wageCompliant,
    housingDeductionCompliant,
    sqmPerWorker,
    arbStvSpaceCompliant,
    sanitaryCompliant,
    violations,
    recommendations,
  }
}
