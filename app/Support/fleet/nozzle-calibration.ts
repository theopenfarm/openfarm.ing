/**
 * Boom Sprayer Nozzle Calibration, German JKI / PflSchG +10% Wear Limit &
 * Swath Coefficient of Variation (CV% <= 10%) Checker.
 */

import { AssessmentRefusal } from '../assessment-refusal'
import { isAbove, roundUp } from '../limits'

export interface NozzleCalibrationInput {
  sprayerId: string
  isoNozzleSize: string
  nominalFlowAt3BarLMin: number
  operatingPressureBar: number
  measuredNozzleFlowsLMin: number[]
}

export interface NozzleDeviationItem {
  nozzleIndex: number
  measuredLMin: number
  deviationPct: number
  wornExceedsJkiLimit: boolean
}

export interface NozzleCalibrationResult {
  sprayerId: string
  isoNozzleSize: string
  expectedNominalLMin: number
  meanFlowLMin: number
  swathCvPct: number
  jkiInspectionPass: boolean
  wornNozzleIndices: number[]
  nozzles: NozzleDeviationItem[]
  recommendations: string[]
}

export const MAX_NOZZLES = 256

export function evaluateNozzleCalibration(input: NozzleCalibrationInput): NozzleCalibrationResult {
  const rawFlows = Array.isArray(input.measuredNozzleFlowsLMin) ? input.measuredNozzleFlowsLMin : []
  // Never a pass for a boom whose last nozzles were left out.
  if (rawFlows.length > MAX_NOZZLES)
    throw new AssessmentRefusal(`At most ${MAX_NOZZLES} nozzles are checked at a time and ${rawFlows.length} were given.`)
  const validHeader = Number.isFinite(input.nominalFlowAt3BarLMin) && input.nominalFlowAt3BarLMin > 0
    && Number.isFinite(input.operatingPressureBar) && input.operatingPressureBar > 0
  const allFlowsValid = rawFlows.length >= 2 && rawFlows.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)

  if (!validHeader || !allFlowsValid) {
    return {
      sprayerId: input.sprayerId,
      isoNozzleSize: input.isoNozzleSize,
      expectedNominalLMin: 0,
      meanFlowLMin: 0,
      swathCvPct: 100,
      jkiInspectionPass: false,
      wornNozzleIndices: [],
      nozzles: [],
      recommendations: ['Invalid nozzle calibration input: provide finite positive pressure/nominal flow and at least 2 finite non-negative nozzle readings.'],
    }
  }

  // Flow scales with sqrt(P / P_ref) where ISO reference pressure = 3.0 bar
  const expected = input.nominalFlowAt3BarLMin * Math.sqrt(input.operatingPressureBar / 3.0)
  const expectedNominalLMin = Number(expected.toFixed(3))
  const mean = rawFlows.reduce((sum, v) => sum + v, 0) / rawFlows.length
  const meanFlowLMin = Number(mean.toFixed(3))

  const variance = rawFlows.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (rawFlows.length - 1)
  const stdDev = Math.sqrt(variance)
  const cvPct = mean > 0 ? (stdDev / mean) * 100 : 100
  const swathCvPct = roundUp(cvPct, 2)

  const nozzles: NozzleDeviationItem[] = rawFlows.map((measured, idx) => {
    const deviation = ((measured - expected) / expected) * 100
    const deviationPct = Math.sign(deviation) * roundUp(Math.abs(deviation), 2)
    const wornExceedsJkiLimit = isAbove(Math.abs(deviation), 10)
    return {
      nozzleIndex: idx + 1,
      measuredLMin: measured,
      deviationPct,
      wornExceedsJkiLimit,
    }
  })

  const wornNozzleIndices = nozzles.filter(n => n.wornExceedsJkiLimit).map(n => n.nozzleIndex)
  const jkiInspectionPass = wornNozzleIndices.length === 0 && !isAbove(cvPct, 10) && mean > 0
  const recommendations: string[] = []

  if (wornNozzleIndices.length > 0) {
    recommendations.push(`Replace worn/clogged nozzles [${wornNozzleIndices.join(', ')}] exceeding JKI +/-10% nominal flow tolerance (${expectedNominalLMin} L/min at ${input.operatingPressureBar} bar).`)
  }
  if (isAbove(cvPct, 10)) {
    recommendations.push(`Boom swath uniformity CV ${swathCvPct}% exceeds JKI 10.0% ceiling; inspect diaphragm check-valves, strainers, and boom pressure drops.`)
  }
  if (jkiInspectionPass) {
    recommendations.push(`Sprayer passes JKI calibration check (mean ${meanFlowLMin} L/min, CV ${swathCvPct}%, 0 out-of-tolerance nozzles).`)
  }

  return {
    sprayerId: input.sprayerId,
    isoNozzleSize: input.isoNozzleSize,
    expectedNominalLMin,
    meanFlowLMin,
    swathCvPct,
    jkiInspectionPass,
    wornNozzleIndices,
    nozzles,
    recommendations,
  }
}
