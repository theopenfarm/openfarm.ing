/**
 * IPM Economic Weed-Damage Threshold (Schadensschwelle, Cousens Hyperbolic Model)
 * & Mechanical vs. Spot-Spray vs. Broadcast Herbicide Strategy Planner.
 */

import { AssessmentRefusal } from '../assessment-refusal'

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
  const validSpecies = Object.prototype.hasOwnProperty.call(WEED_PARAMS, input.species)
  const validNumbers = Number.isFinite(input.weedDensityPlantsPerM2) && input.weedDensityPlantsPerM2 >= 0
    && Number.isFinite(input.cropYieldPotentialTonnesPerHa) && input.cropYieldPotentialTonnesPerHa >= 0
    && Number.isFinite(input.grainPriceEurPerTonne) && input.grainPriceEurPerTonne >= 0
    && Number.isFinite(input.cropBbchStage) && input.cropBbchStage >= 0 && input.cropBbchStage <= 99
    && Number.isFinite(input.broadcastCostEurPerHa) && input.broadcastCostEurPerHa >= 0
    && Number.isFinite(input.mechanicalHoeCostEurPerHa) && input.mechanicalHoeCostEurPerHa >= 0
    && Number.isFinite(input.spotSprayCoveragePct) && input.spotSprayCoveragePct >= 0 && input.spotSprayCoveragePct <= 100

  // "No treatment" would be an answer; an unreadable count has none.
  if (!validSpecies || !validNumbers)
    throw new AssessmentRefusal('Weed scouting figures must name a known species and give counts, prices and costs of 0 or more, BBCH 0-99 and coverage 0-100 %.')

  const params = WEED_PARAMS[input.species]
  const d = input.weedDensityPlantsPerM2
  // Cousens (1985) hyperbolic yield loss: YL% = (I * d) / (1 + (I * d) / A)
  const yieldLossPct = (params.I * d) / (1 + (params.I * d) / params.A)
  const estimatedYieldLossPct = Number(yieldLossPct.toFixed(2))
  const revenueLoss = input.cropYieldPotentialTonnesPerHa * (yieldLossPct / 100) * input.grainPriceEurPerTonne
  const estimatedRevenueLossEurPerHa = Number(revenueLoss.toFixed(2))

  const spotFraction = Math.max(0.05, Math.min(1, input.spotSprayCoveragePct / 100))
  const spotSprayCost = input.broadcastCostEurPerHa * spotFraction + 14
  const spotSprayCostEurPerHa = Number(spotSprayCost.toFixed(2))
  // Treatment pays only where weeds cost something: with no weeds, or no loss, a free
  // treatment is still no reason to treat.
  const cheapestTreatmentEurPerHa = Math.min(input.mechanicalHoeCostEurPerHa, spotSprayCost, input.broadcastCostEurPerHa)
  const thresholdExceeded = d > 0 && (d >= params.threshold
    || (revenueLoss > 0 && revenueLoss >= cheapestTreatmentEurPerHa))

  let recommendedStrategy: WeedThresholdEvaluation['recommendedStrategy'] = 'no_treatment_below_threshold'
  let rationale = d === 0
    ? 'No weeds were found: no treatment needed.'
    : `Weed density (${d}/m^2) stays below IPM economic threshold (${params.threshold}/m^2).`

  if (thresholdExceeded) {
    if (input.herbicideResistanceSuspected && input.cropBbchStage <= 31) {
      recommendedStrategy = 'camera_mechanical_hoe'
      rationale = 'Suspected herbicide resistance: prioritize camera-guided mechanical hoeing at BBCH <= 31 to break resistance cycle.'
    }
    else if (input.spotSprayCoveragePct <= 45 && spotSprayCost < input.broadcastCostEurPerHa) {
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
