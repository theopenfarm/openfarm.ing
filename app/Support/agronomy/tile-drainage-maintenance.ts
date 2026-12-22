/**
 * Subsurface Tile-Drainage Maintenance, Ferrous Iron-Ochre Clogging &
 * Controlled-Drainage Weir Planner.
 */

export interface TileDrainageInput {
  drainSystemId: string
  ferrousIronMgPerL: number
  drainWaterPh: number
  measuredOutletFlowLSec: number
  expectedDesignFlowLSec: number
  yearsSinceLastJetFlush: number
  waterTableDepthCm: number
  drySpellForecastDays: number
}

export interface TileDrainageResult {
  drainSystemId: string
  ochreCloggingRisk: 'low' | 'moderate' | 'high'
  flowEfficiencyPct: number
  blockageSuspected: boolean
  flushRecommended: boolean
  weirPositionAdvice: 'open_free_drainage' | 'raise_weir_for_subirrigation' | 'inspect_outlet_first'
  findings: string[]
  recommendations: string[]
}

export function evaluateTileDrainageMaintenance(input: TileDrainageInput): TileDrainageResult {
  const findings: string[] = []
  const recommendations: string[] = []

  const invalid = !Number.isFinite(input.ferrousIronMgPerL) || input.ferrousIronMgPerL < 0
    || !Number.isFinite(input.drainWaterPh) || input.drainWaterPh <= 0 || input.drainWaterPh > 14
    || !Number.isFinite(input.measuredOutletFlowLSec) || input.measuredOutletFlowLSec < 0
    || !Number.isFinite(input.expectedDesignFlowLSec) || input.expectedDesignFlowLSec <= 0
    || !Number.isFinite(input.yearsSinceLastJetFlush) || input.yearsSinceLastJetFlush < 0
    || !Number.isFinite(input.waterTableDepthCm) || input.waterTableDepthCm < 0
    || !Number.isFinite(input.drySpellForecastDays) || input.drySpellForecastDays < 0

  if (invalid) {
    return {
      drainSystemId: input.drainSystemId,
      ochreCloggingRisk: 'high',
      flowEfficiencyPct: 0,
      blockageSuspected: true,
      flushRecommended: true,
      weirPositionAdvice: 'inspect_outlet_first',
      findings: ['Invalid or zero design-flow / water-quality telemetry; inspect drain outlet before adjusting weir.'],
      recommendations: ['Verify positive expectedDesignFlowLSec and outlet flow meter calibration.'],
    }
  }

  const flowEfficiency = Math.min(150, (input.measuredOutletFlowLSec / input.expectedDesignFlowLSec) * 100)
  const flowEfficiencyPct = Number(flowEfficiency.toFixed(1))

  let ochreCloggingRisk: TileDrainageResult['ochreCloggingRisk'] = 'low'
  if (input.ferrousIronMgPerL >= 3.0 || (input.ferrousIronMgPerL >= 1.5 && input.drainWaterPh <= 6.5)) {
    ochreCloggingRisk = 'high'
    findings.push(`High iron-ochre precipitation hazard (Fe2+ = ${input.ferrousIronMgPerL} mg/L, pH ${input.drainWaterPh}).`)
  }
  else if (input.ferrousIronMgPerL >= 1.0) {
    ochreCloggingRisk = 'moderate'
    findings.push(`Moderate iron-ochre accumulation risk (Fe2+ = ${input.ferrousIronMgPerL} mg/L).`)
  }

  const blockageSuspected = flowEfficiency < 55 && input.waterTableDepthCm < 75
  if (blockageSuspected) {
    findings.push(`Outlet flow is only ${flowEfficiencyPct}% of design despite high water table (${input.waterTableDepthCm} cm); lateral silt or ochre blockage suspected.`)
  }

  const maxFlushIntervalYrs = ochreCloggingRisk === 'high' ? 2 : ochreCloggingRisk === 'moderate' ? 4 : 7
  const flushRecommended = blockageSuspected || input.yearsSinceLastJetFlush >= maxFlushIntervalYrs
  if (flushRecommended) {
    recommendations.push(`Schedule low-pressure (<= 20 bar at nozzle) drain jet-flushing; interval threshold is ${maxFlushIntervalYrs} years for ${ochreCloggingRisk} ochre risk.`)
  }

  let weirPositionAdvice: TileDrainageResult['weirPositionAdvice'] = 'open_free_drainage'
  if (blockageSuspected) {
    weirPositionAdvice = 'inspect_outlet_first'
  }
  else if (input.drySpellForecastDays >= 10 && input.waterTableDepthCm >= 65) {
    weirPositionAdvice = 'raise_weir_for_subirrigation'
    recommendations.push(`Raise controlled-drainage weir to 55-65 cm below surface to conserve soil moisture ahead of ${input.drySpellForecastDays}-day dry spell.`)
  }
  else {
    recommendations.push('Keep control weir lowered for trafficable rootzone aeration.')
  }

  if (findings.length === 0) {
    findings.push(`Tile drainage performing normally (${flowEfficiencyPct}% design flow, ${ochreCloggingRisk} ochre risk).`)
  }

  return {
    drainSystemId: input.drainSystemId,
    ochreCloggingRisk,
    flowEfficiencyPct,
    blockageSuspected,
    flushRecommended,
    weirPositionAdvice,
    findings,
    recommendations,
  }
}
