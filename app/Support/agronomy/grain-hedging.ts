/**
 * Agricultural Commodity Forward-Contract, MATIF/Euronext Hedge Ratio
 * & Basis Risk Calculator.
 */

export interface GrainHedgingInput {
  commodity: 'milling_wheat' | 'rapeseed' | 'feed_barley' | 'corn'
  expectedHarvestTonnes: number
  alreadyForwardSoldTonnes: number
  proposedNewSaleTonnes: number
  matifFuturesEurPerTonne: number
  regionalBasisEurPerTonne: number
  breakEvenCostEurPerTonne: number
  isPreHarvest: boolean
  initialMarginPct?: number
}

export interface GrainHedgingEvaluation {
  effectiveFarmGateEurPerTonne: number
  netMarginEurPerTonne: number
  projectedHedgeRatioPct: number
  maxRecommendedPreHarvestPct: number
  washoutOverHedgeRisk: boolean
  recommendedMarginBufferEur: number
  verdict: 'lock_profitable_tranche' | 'hold_below_breakeven' | 'block_over_hedged'
  guidance: string
}

export function evaluateGrainHedging(input: GrainHedgingInput): GrainHedgingEvaluation {
  const numericsOk = [
    input.expectedHarvestTonnes,
    input.alreadyForwardSoldTonnes,
    input.proposedNewSaleTonnes,
    input.matifFuturesEurPerTonne,
    input.regionalBasisEurPerTonne,
    input.breakEvenCostEurPerTonne,
  ].every(v => typeof v === 'number' && Number.isFinite(v))

  if (!numericsOk || input.expectedHarvestTonnes <= 0) {
    return {
      effectiveFarmGateEurPerTonne: 0,
      netMarginEurPerTonne: 0,
      projectedHedgeRatioPct: 100,
      maxRecommendedPreHarvestPct: input.isPreHarvest ? 65 : 100,
      washoutOverHedgeRisk: true,
      recommendedMarginBufferEur: 0,
      verdict: 'block_over_hedged',
      guidance: 'Invalid non-finite or non-positive tonnage/price parameters: forward sale blocked.',
    }
  }

  const expected = Math.max(1, input.expectedHarvestTonnes)
  const effectiveFarmGateEurPerTonne = Number((input.matifFuturesEurPerTonne + input.regionalBasisEurPerTonne).toFixed(2))
  const netMarginEurPerTonne = Number((effectiveFarmGateEurPerTonne - input.breakEvenCostEurPerTonne).toFixed(2))

  const totalSold = Math.max(0, input.alreadyForwardSoldTonnes) + Math.max(0, input.proposedNewSaleTonnes)
  const projectedHedgeRatioPct = Number(((totalSold / expected) * 100).toFixed(1))
  const maxRecommendedPreHarvestPct = input.isPreHarvest ? 65 : 100
  const washoutOverHedgeRisk = projectedHedgeRatioPct > maxRecommendedPreHarvestPct

  const marginPct = Math.max(5, Math.min(30, input.initialMarginPct ?? 12)) / 100
  const recommendedMarginBufferEur = Number((totalSold * input.matifFuturesEurPerTonne * marginPct).toFixed(2))

  let verdict: GrainHedgingEvaluation['verdict'] = 'lock_profitable_tranche'
  let guidance = `Tranche locks EUR ${netMarginEurPerTonne.toFixed(2)}/t above break-even at ${projectedHedgeRatioPct}% hedged.`

  if (washoutOverHedgeRisk) {
    verdict = 'block_over_hedged'
    guidance = `Pre-harvest hedge ratio (${projectedHedgeRatioPct}%) exceeds 65% safety cap: reduce tranche to avoid drought washout buy-back penalties.`
  }
  else if (netMarginEurPerTonne < 0) {
    verdict = 'hold_below_breakeven'
    guidance = `Net farm-gate bid (EUR ${effectiveFarmGateEurPerTonne.toFixed(2)}/t) sits EUR ${Math.abs(netMarginEurPerTonne).toFixed(2)}/t below break-even cost.`
  }

  return {
    effectiveFarmGateEurPerTonne,
    netMarginEurPerTonne,
    projectedHedgeRatioPct,
    maxRecommendedPreHarvestPct,
    washoutOverHedgeRisk,
    recommendedMarginBufferEur,
    verdict,
    guidance,
  }
}
