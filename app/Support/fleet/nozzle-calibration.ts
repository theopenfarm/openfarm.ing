/**
 * Boom Sprayer Nozzle Calibration, German JKI / PflSchG +10% Wear Limit &
 * Swath Coefficient of Variation (CV% <= 10%) Checker.
 */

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

export function evaluateNozzleCalibration(input: NozzleCalibrationInput): NozzleCalibrationResult {
  // Flow scales with sqrt(P / P_ref) where ISO reference pressure = 3.0 bar
  const expectedNominalLMin = Number((input.nominalFlowAt3BarLMin * Math.sqrt(Math.max(0.1, input.operatingPressureBar) / 3.0)).toFixed(3))
  const flows = input.measuredNozzleFlowsLMin
  const meanFlowLMin = flows.length > 0
    ? Number((flows.reduce((sum, v) => sum + v, 0) / flows.length).toFixed(3))
    : 0

  const variance = flows.length > 1
    ? flows.reduce((acc, v) => acc + (v - meanFlowLMin) ** 2, 0) / (flows.length - 1)
    : 0
  const stdDev = Math.sqrt(variance)
  const swathCvPct = meanFlowLMin > 0 ? Number(((stdDev / meanFlowLMin) * 100).toFixed(2)) : 0

  const nozzles: NozzleDeviationItem[] = flows.map((measured, idx) => {
    const deviationPct = expectedNominalLMin > 0
      ? Number((((measured - expectedNominalLMin) / expectedNominalLMin) * 100).toFixed(2))
      : 0
    const wornExceedsJkiLimit = Math.abs(deviationPct) > 10.0
    return {
      nozzleIndex: idx + 1,
      measuredLMin: measured,
      deviationPct,
      wornExceedsJkiLimit,
    }
  })

  const wornNozzleIndices = nozzles.filter(n => n.wornExceedsJkiLimit).map(n => n.nozzleIndex)
  const jkiInspectionPass = wornNozzleIndices.length === 0 && swathCvPct <= 10.0 && flows.length > 0
  const recommendations: string[] = []

  if (wornNozzleIndices.length > 0) {
    recommendations.push(`Replace worn/clogged nozzles [${wornNozzleIndices.join(', ')}] exceeding JKI +/-10% nominal flow tolerance (${expectedNominalLMin} L/min at ${input.operatingPressureBar} bar).`)
  }
  if (swathCvPct > 10.0) {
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
