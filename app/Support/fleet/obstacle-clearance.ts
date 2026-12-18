/**
 * Overhead Power-Line (VDE 0105 Freileitung) & Headland Boom Clearance Safety Gate.
 *
 * Enforces statutory electrical minimum clearances for wide sprayer booms (> 12 m)
 * and heavy agricultural drones near overhead 20 kV / 110 kV / 380 kV power lines
 * and headland ditches/hedgerows.
 */

export interface ObstacleClearanceInput {
  assetKind: 'sprayer_boom' | 'drone_sprayer' | 'combine_auger'
  operatingHeightM: number
  boomOrSpanWidthM: number
  lineVoltageKv: 0 | 20 | 110 | 220 | 380
  lineHeightM: number
  horizontalDistanceToLineM: number
  headlandWidthM?: number
}

export interface ObstacleClearanceVerdict {
  cleared: boolean
  requiredElectricalClearanceM: number
  measuredClearanceM: number
  headlandClearanceOk: boolean
  blocks: string[]
  advisory: string
}

function vde0105ClearanceM(voltageKv: number): number {
  if (voltageKv <= 0)
    return 0
  if (voltageKv <= 30)
    return 3.0
  if (voltageKv <= 110)
    return 4.0
  return 5.0
}

export function evaluateObstacleClearance(input: ObstacleClearanceInput): ObstacleClearanceVerdict {
  const reqM = vde0105ClearanceM(input.lineVoltageKv)
  const verticalGap = Math.max(0, input.lineHeightM - input.operatingHeightM)
  const horizGap = Math.max(0, input.horizontalDistanceToLineM)
  // Closest 2D distance from asset envelope to power line conductor.
  const measuredClearanceM = Number(Math.hypot(verticalGap, horizGap).toFixed(2))
  const blocks: string[] = []

  if (input.lineVoltageKv > 0 && measuredClearanceM < reqM) {
    blocks.push(`VDE 0105 electrical hazard: ${measuredClearanceM} m clearance to ${input.lineVoltageKv} kV line is below mandatory ${reqM} m minimum.`)
  }
  if (input.lineVoltageKv > 0 && input.operatingHeightM >= input.lineHeightM - 1.0 && horizGap < reqM + input.boomOrSpanWidthM / 2) {
    blocks.push('Boom or drone span risks direct contact with overhead conductor during folding or turning.')
  }

  const headland = Number(input.headlandWidthM ?? input.boomOrSpanWidthM)
  const headlandClearanceOk = headland >= Math.max(6, input.boomOrSpanWidthM * 0.5)
  if (!headlandClearanceOk)
    blocks.push(`Headland width ${headland} m is too narrow for safe ${input.boomOrSpanWidthM} m boom turn near ditch/hedgerow.`)

  return {
    cleared: blocks.length === 0,
    requiredElectricalClearanceM: reqM,
    measuredClearanceM,
    headlandClearanceOk,
    blocks,
    advisory: blocks.length === 0
      ? `Electrical (${measuredClearanceM} m >= ${reqM} m VDE 0105) and headland clearances verified.`
      : 'Lock boom fold / hold drone mission until safe clearance corridor is confirmed.',
  }
}
