/**
 * Automated Milking System (AMS / Lely / DeLaval) Queue Saturation,
 * Quarter Conductivity Mastitis Early-Warning & Fetch-Cow Optimizer.
 */

import { isBelow } from '../limits'

export interface MilkingRobotInput {
  cowsAssignedToBox: number
  dailyMilkingsCompleted: number
  robotFreeTimePct: number
  hoursSinceLongestCowMilking: number
  quarterConductivityMsCm: number
  baselineConductivityMsCm: number
  cowYieldDropPct: number
}

export interface MilkingRobotEvaluation {
  boxStatus: 'optimal' | 'congested' | 'overloaded'
  milkingsPerCowPerDay: number
  fetchCowAlert: boolean
  mastitisEarlyWarning: boolean
  conductivityRatio: number
  advisories: string[]
}

export function evaluateMilkingRobot(input: MilkingRobotInput): MilkingRobotEvaluation {
  const numericsOk = [
    input.cowsAssignedToBox,
    input.dailyMilkingsCompleted,
    input.robotFreeTimePct,
    input.hoursSinceLongestCowMilking,
    input.quarterConductivityMsCm,
    input.baselineConductivityMsCm,
    input.cowYieldDropPct,
  ].every(v => typeof v === 'number' && Number.isFinite(v)) && input.cowsAssignedToBox > 0 && input.baselineConductivityMsCm > 0

  if (!numericsOk) {
    return {
      boxStatus: 'overloaded',
      milkingsPerCowPerDay: 0,
      fetchCowAlert: true,
      mastitisEarlyWarning: true,
      conductivityRatio: 0,
      advisories: ['Fail-closed AMS alarm: non-finite milking robot or quarter-conductivity sensor telemetry.'],
    }
  }
  const cows = input.cowsAssignedToBox
  const milkingsPerCowPerDay = Number((Math.max(0, input.dailyMilkingsCompleted) / cows).toFixed(2))
  const rawRatio = input.quarterConductivityMsCm / input.baselineConductivityMsCm
  const conductivityRatio = Number(rawRatio.toFixed(2))
  const advisories: string[] = []

  let boxStatus: MilkingRobotEvaluation['boxStatus'] = 'optimal'
  if (cows > 65 || input.robotFreeTimePct < 10 || input.dailyMilkingsCompleted > 190) {
    boxStatus = 'overloaded'
    advisories.push(`AMS robot overloaded (${cows} cows, ${input.robotFreeTimePct}% free time): rebalance 5-8 cows to adjacent box so low-rank heifers are not starved out.`)
  }
  else if (cows > 60 || input.robotFreeTimePct < 15) {
    boxStatus = 'congested'
    advisories.push(`AMS free time (${input.robotFreeTimePct}%) below 15% target: audit liner prep time and gate traffic flow.`)
  }

  const fetchCowAlert = input.hoursSinceLongestCowMilking > 14
  if (fetchCowAlert) {
    advisories.push(`Fetch-cow alert: longest milking interval reached ${input.hoursSinceLongestCowMilking} h (> 14 h).`)
  }

  // Clinical mastitis early indicator: quarter EC >= 1.15x baseline AND/OR yield drop >= 20%
  const mastitisEarlyWarning = !isBelow(rawRatio, 1.15) || (!isBelow(rawRatio, 1.08) && input.cowYieldDropPct >= 20)
  if (mastitisEarlyWarning) {
    advisories.push(`Early mastitis alert (quarter EC ${conductivityRatio}x baseline, yield drop ${input.cowYieldDropPct}%): divert milk and run California Mastitis Test (CMT).`)
  }

  return {
    boxStatus,
    milkingsPerCowPerDay,
    fetchCowAlert,
    mastitisEarlyWarning,
    conductivityRatio,
    advisories,
  }
}
