/**
 * Seasonal Harvest-Crew MiLoG Minimum Wage (2026 floor: 13.90 EUR/h),
 * Piece-Rate Floor & ArbStV / SvEV Housing Compliance Auditor.
 */

import { isBelow, roundDown } from '../limits'

export interface SeasonalCrewInput {
  crewLabel: string
  workerCount: number
  hoursWorkedPerWorker: number
  grossPayPerWorkerEur: number
  monthlyHousingDeductionEur: number
  bunkroomTotalSqm: number
  toiletCount: number
  sharedBunkroom?: boolean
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

const GERMAN_2026_MILOG_FLOOR_EUR = 13.90
const SVEV_SHARED_BUNKROOM_MAX_EUR = 114.0
const SVEV_SINGLE_ROOM_MAX_EUR = 278.0

export function evaluateSeasonalCrewCompliance(input: SeasonalCrewInput): SeasonalCrewResult {
  const invalid = !Number.isFinite(input.workerCount) || input.workerCount <= 0
    || !Number.isFinite(input.hoursWorkedPerWorker) || input.hoursWorkedPerWorker <= 0
    || !Number.isFinite(input.grossPayPerWorkerEur) || input.grossPayPerWorkerEur < 0
    || !Number.isFinite(input.monthlyHousingDeductionEur) || input.monthlyHousingDeductionEur < 0
    || !Number.isFinite(input.bunkroomTotalSqm) || input.bunkroomTotalSqm < 0
    || !Number.isFinite(input.toiletCount) || input.toiletCount < 0

  if (invalid) {
    return {
      crewLabel: input.crewLabel,
      compliant: false,
      effectiveHourlyWageEur: 0,
      statutoryMinWageEur: GERMAN_2026_MILOG_FLOOR_EUR,
      wageCompliant: false,
      housingDeductionCompliant: false,
      sqmPerWorker: 0,
      arbStvSpaceCompliant: false,
      sanitaryCompliant: false,
      violations: ['Non-finite or invalid seasonal crew payroll/housing inputs; compliance check failed closed.'],
      recommendations: ['Verify worker count, hours, gross pay, housing deduction, and bunkroom area.'],
    }
  }

  // Enforce statutory German 2026 MiLoG floor (caller cannot spoof statutoryMinWageEur below 13.90 EUR/h)
  const requestedMinWage = input.statutoryMinWageEur
  const statutoryMinWageEur = typeof requestedMinWage === 'number' && Number.isFinite(requestedMinWage)
    ? Math.max(GERMAN_2026_MILOG_FLOOR_EUR, requestedMinWage)
    : GERMAN_2026_MILOG_FLOOR_EUR

  // SvEV §2(3): shared bunkroom / multi-occupancy seasonal quarters cap at <= 114 EUR/mo (vs 278 EUR single room)
  const isShared = input.sharedBunkroom !== false
  const statutoryHousingCap = isShared ? SVEV_SHARED_BUNKROOM_MAX_EUR : SVEV_SINGLE_ROOM_MAX_EUR
  const requestedHousingCap = input.maxMonthlyHousingDeductionEur
  const maxHousingDeduction = typeof requestedHousingCap === 'number' && Number.isFinite(requestedHousingCap) && requestedHousingCap > 0
    ? Math.min(statutoryHousingCap, requestedHousingCap)
    : statutoryHousingCap

  const rawHourlyWageEur = input.grossPayPerWorkerEur / input.hoursWorkedPerWorker
  const rawSqmPerWorker = input.bunkroomTotalSqm / input.workerCount
  const effectiveHourlyWageEur = roundDown(rawHourlyWageEur, 2)
  const sqmPerWorker = roundDown(rawSqmPerWorker, 2)

  // Compare unrounded statutory ratios before rounding for display so 13.896 EUR/h or 5.996 m^2 never rounds into compliance.
  const wageCompliant = !isBelow(rawHourlyWageEur, statutoryMinWageEur)
  const housingDeductionCompliant = input.monthlyHousingDeductionEur <= maxHousingDeduction
  // German ASR A4.4 / ArbStV guideline: minimum 6.0 m^2 sleeping area per worker
  const arbStvSpaceCompliant = !isBelow(rawSqmPerWorker, 6)
  // Minimum 1 toilet per 8 seasonal workers
  const requiredToilets = Math.max(1, Math.ceil(input.workerCount / 8))
  const sanitaryCompliant = input.toiletCount >= requiredToilets

  const violations: string[] = []
  const recommendations: string[] = []

  if (!wageCompliant) {
    violations.push(`Effective hourly pay EUR ${effectiveHourlyWageEur}/h is below 2026 MiLoG floor EUR ${statutoryMinWageEur.toFixed(2)}/h.`)
    recommendations.push('Top up piece-rate payroll immediately so every worker meets or exceeds the statutory MiLoG floor.')
  }
  if (!housingDeductionCompliant) {
    violations.push(`Monthly housing deduction EUR ${input.monthlyHousingDeductionEur} exceeds SvEV ${isShared ? 'shared bunkroom' : 'single room'} cap EUR ${maxHousingDeduction}.`)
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
