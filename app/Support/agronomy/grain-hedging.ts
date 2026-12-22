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
  /** The broker's initial margin, per cent of the futures price. */
  initialMarginPct: number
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
    input.initialMarginPct,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.expectedHarvestTonnes > 0
    && input.alreadyForwardSoldTonnes >= 0
    && input.proposedNewSaleTonnes >= 0
    && input.matifFuturesEurPerTonne >= 0
    && input.breakEvenCostEurPerTonne >= 0
    && input.initialMarginPct >= 0

  if (!numericsOk) {
    return {
      effectiveFarmGateEurPerTonne: 0,
      netMarginEurPerTonne: 0,
      projectedHedgeRatioPct: 100,
      maxRecommendedPreHarvestPct: input.isPreHarvest ? 65 : 100,
      washoutOverHedgeRisk: true,
      recommendedMarginBufferEur: 0,
      verdict: 'block_over_hedged',
      guidance: 'Invalid non-finite or negative tonnage/price/margin parameters: forward sale blocked.',
    }
  }

  const expected = input.expectedHarvestTonnes
  const farmGate = input.matifFuturesEurPerTonne + input.regionalBasisEurPerTonne
  const netMargin = farmGate - input.breakEvenCostEurPerTonne
  const effectiveFarmGateEurPerTonne = Number(farmGate.toFixed(2))
  const netMarginEurPerTonne = Number(netMargin.toFixed(2))

  const totalSold = input.alreadyForwardSoldTonnes + input.proposedNewSaleTonnes
  const projectedHedgeRatioPct = Number(((totalSold / expected) * 100).toFixed(1))
  const maxRecommendedPreHarvestPct = input.isPreHarvest ? 65 : 100
  const washoutOverHedgeRisk = totalSold > expected * maxRecommendedPreHarvestPct / 100

  // At least 5 per cent is set aside, whatever the broker asks for.
  const marginPct = Math.max(5, input.initialMarginPct) / 100
  const recommendedMarginBufferEur = Number((totalSold * input.matifFuturesEurPerTonne * marginPct).toFixed(2))

  let verdict: GrainHedgingEvaluation['verdict'] = 'lock_profitable_tranche'
  let guidance = `Tranche locks EUR ${netMarginEurPerTonne.toFixed(2)}/t above break-even at ${projectedHedgeRatioPct}% hedged.`

  if (washoutOverHedgeRisk) {
    verdict = 'block_over_hedged'
    guidance = input.isPreHarvest
      ? `Pre-harvest hedge ratio (${projectedHedgeRatioPct}%) exceeds 65% safety cap: reduce tranche to avoid drought washout buy-back penalties.`
      : `Post-harvest sales (${projectedHedgeRatioPct}%) exceed 100% of harvested inventory: reduce tranche to avoid short-delivery default.`
  }
  else if (netMargin < 0) {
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
