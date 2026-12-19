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

const VALID_ASSET_KINDS = new Set<ObstacleClearanceInput['assetKind']>(['sprayer_boom', 'drone_sprayer', 'combine_auger'])

export function evaluateObstacleClearance(input: ObstacleClearanceInput): ObstacleClearanceVerdict {
  const validKind = VALID_ASSET_KINDS.has(input.assetKind)
  const voltageKv = Number(input.lineVoltageKv)
  const operatingHeightM = Number(input.operatingHeightM)
  const lineHeightM = Number(input.lineHeightM)
  const boomWidthM = Number(input.boomOrSpanWidthM)
  const horizontalDistM = Number(input.horizontalDistanceToLineM)

  if (
    !validKind
    || !Number.isFinite(voltageKv) || voltageKv < 0
    || !Number.isFinite(operatingHeightM) || operatingHeightM < 0
    || !Number.isFinite(lineHeightM) || lineHeightM < 0
    || !Number.isFinite(boomWidthM) || boomWidthM <= 0
    || !Number.isFinite(horizontalDistM) || horizontalDistM < 0
  ) {
    return {
      cleared: false,
      requiredElectricalClearanceM: 5.0,
      measuredClearanceM: 0,
      headlandClearanceOk: false,
      blocks: ['Invalid assetKind or non-finite/negative obstacle clearance geometry; defaulting to blocked (fail-closed).'],
      advisory: 'Provide valid assetKind and finite non-negative clearance geometry before operating near overhead lines.',
    }
  }

  const reqM = vde0105ClearanceM(voltageKv)
  // Ground booms/augers extend continuously from 0 to operatingHeightM: if operatingHeightM >= lineHeightM,
  // vertical clearance is 0 (never |lineHeightM - operatingHeightM|, which treats taller booms as "above" the wire).
  const verticalGap = input.assetKind === 'drone_sprayer'
    ? Math.abs(lineHeightM - operatingHeightM)
    : Math.max(0, lineHeightM - operatingHeightM)
  // Measure horizontal gap to the closest boom or wing tip, not the machine centerline.
  const effectiveHorizGap = Math.max(0, horizontalDistM - boomWidthM / 2)
  const measuredClearanceM = Number(Math.hypot(verticalGap, effectiveHorizGap).toFixed(2))
  const blocks: string[] = []

  if (voltageKv > 0 && measuredClearanceM < reqM) {
    blocks.push(`VDE 0105 electrical hazard: ${measuredClearanceM} m boom-tip clearance to ${voltageKv} kV line is below mandatory ${reqM} m minimum.`)
  }
  if (voltageKv > 0 && operatingHeightM >= lineHeightM - 1.0 && effectiveHorizGap < reqM) {
    blocks.push('Boom or drone span risks direct contact with overhead conductor during folding or turning.')
  }

  // Headland boom turning width applies to ground machines (sprayer_boom / combine_auger), not aerial drones.
  let headlandClearanceOk = true
  if (input.assetKind !== 'drone_sprayer') {
    const requiredHeadlandM = Math.max(6, boomWidthM * 0.5)
    const headland = input.headlandWidthM !== undefined ? Number(input.headlandWidthM) : Math.max(requiredHeadlandM, boomWidthM)
    headlandClearanceOk = Number.isFinite(headland) && headland >= requiredHeadlandM
    if (!headlandClearanceOk)
      blocks.push(`Headland width ${headland} m is too narrow for safe ${boomWidthM} m boom turn near ditch/hedgerow.`)
  }
  else if (input.headlandWidthM !== undefined) {
    const headland = Number(input.headlandWidthM)
    headlandClearanceOk = Number.isFinite(headland) && headland >= 0
    if (!headlandClearanceOk)
      blocks.push('Invalid negative or non-finite headlandWidthM parameter.')
  }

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
