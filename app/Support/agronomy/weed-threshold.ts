/**
 * IPM Economic Weed-Damage Threshold (Schadensschwelle, Cousens Hyperbolic Model)
 * & Mechanical vs. Spot-Spray vs. Broadcast Herbicide Strategy Planner.
 */

export type WeedSpecies = 'blackgrass_alopecurus' | 'cleavers_galium' | 'chamomile' | 'wild_oat'

export interface WeedThresholdInput {
  species: WeedSpecies
  weedDensityPlantsPerM2: number
  cropYieldPotentialTonnesPerHa: number
  grainPriceEurPerTonne: number
  cropBbchStage: number
  herbicideResistanceSuspected: boolean
  broadcastCostEurPerHa: number
  mechanicalHoeCostEurPerHa: number
  spotSprayCoveragePct: number
}

export interface WeedThresholdEvaluation {
  thresholdPlantsPerM2: number
  thresholdExceeded: boolean
  estimatedYieldLossPct: number
  estimatedRevenueLossEurPerHa: number
  spotSprayCostEurPerHa: number
  recommendedStrategy: 'no_treatment_below_threshold' | 'camera_mechanical_hoe' | 'drone_spot_spray' | 'broadcast_herbicide'
  rationale: string
}

// Cousens parameters (I = initial slope % yield loss per weed/m^2, A = max yield loss %) and German IPM thresholds
const WEED_PARAMS: Record<WeedSpecies, { I: number, A: number, threshold: number }> = {
  blackgrass_alopecurus: { I: 0.45, A: 65, threshold: 20 },
  cleavers_galium: { I: 6.5, A: 60, threshold: 0.5 },
  chamomile: { I: 0.7, A: 40, threshold: 10 },
  wild_oat: { I: 1.1, A: 55, threshold: 8 },
}

export function evaluateWeedThreshold(input: WeedThresholdInput): WeedThresholdEvaluation {
  const params = WEED_PARAMS[input.species]
  const d = Math.max(0, input.weedDensityPlantsPerM2)
  // Cousens (1985) hyperbolic yield loss: YL% = (I * d) / (1 + (I * d) / A)
  const estimatedYieldLossPct = Number(((params.I * d) / (1 + (params.I * d) / params.A)).toFixed(2))
  const estimatedRevenueLossEurPerHa = Number(
    (input.cropYieldPotentialTonnesPerHa * (estimatedYieldLossPct / 100) * input.grainPriceEurPerTonne).toFixed(2),
  )

  const spotFraction = Math.max(0.05, Math.min(1, input.spotSprayCoveragePct / 100))
  const spotSprayCostEurPerHa = Number((input.broadcastCostEurPerHa * spotFraction + 14).toFixed(2))
  const thresholdExceeded = d >= params.threshold || estimatedRevenueLossEurPerHa >= Math.min(input.mechanicalHoeCostEurPerHa, spotSprayCostEurPerHa, input.broadcastCostEurPerHa)

  let recommendedStrategy: WeedThresholdEvaluation['recommendedStrategy'] = 'no_treatment_below_threshold'
  let rationale = `Weed density (${d}/m^2) stays below IPM economic threshold (${params.threshold}/m^2).`

  if (thresholdExceeded) {
    if (input.herbicideResistanceSuspected && input.cropBbchStage <= 31) {
      recommendedStrategy = 'camera_mechanical_hoe'
      rationale = 'Suspected herbicide resistance: prioritize camera-guided mechanical hoeing at BBCH <= 31 to break resistance cycle.'
    }
    else if (input.spotSprayCoveragePct <= 45 && spotSprayCostEurPerHa < input.broadcastCostEurPerHa) {
      recommendedStrategy = 'drone_spot_spray'
      rationale = `Patchy weed distribution (${input.spotSprayCoveragePct}% area): precision spot-spraying cuts chemical load and saves EUR ${(input.broadcastCostEurPerHa - spotSprayCostEurPerHa).toFixed(2)}/ha.`
    }
    else if (input.cropBbchStage <= 29 && input.mechanicalHoeCostEurPerHa <= input.broadcastCostEurPerHa) {
      recommendedStrategy = 'camera_mechanical_hoe'
      rationale = 'Early BBCH window favors chemical-free camera-guided mechanical weeding under EU IPM guidelines.'
    }
    else {
      recommendedStrategy = 'broadcast_herbicide'
      rationale = 'Uniform high weed pressure exceeds mechanical/spot-spray thresholds; rotate HRAC mode of action.'
    }
  }

  return {
    thresholdPlantsPerM2: params.threshold,
    thresholdExceeded,
    estimatedYieldLossPct,
    estimatedRevenueLossEurPerHa,
    spotSprayCostEurPerHa,
    recommendedStrategy,
    rationale,
  }
}
