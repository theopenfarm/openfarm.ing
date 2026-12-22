/**
 * Tractor Axle Ballast, Front/Rear Static Weight-Split & Draft-Force Slip Optimizer.
 */

import { AssessmentRefusal } from '../assessment-refusal'
import { isAbove, isBelow } from '../limits'

export const IMPLEMENT_HITCH_TYPES = ['three_point_mounted', 'semi_mounted_pulled', 'heavy_drawbar_towed'] as const

export type ImplementHitchType = typeof IMPLEMENT_HITCH_TYPES[number]

export interface TractorBallastInput {
  enginePowerKw: number
  currentFrontAxleKg: number
  currentRearAxleKg: number
  hitchType: ImplementHitchType
  annualHeavyDraftHours: number
  dieselEurPerLiter?: number
}

export interface TractorBallastEvaluation {
  totalMassKg: number
  currentFrontSharePct: number
  targetFrontSharePct: number
  kgPerKw: number
  targetKgPerKw: number
  recommendedFrontBallastDeltaKg: number
  recommendedRearBallastDeltaKg: number
  status: 'balanced' | 'add_front_ballast' | 'add_ballast' | 'reduce_excess_ballast' | 'rebalance_rear'
  /** `null` when a change is due and no diesel price was given. */
  estimatedAnnualDieselSavingsEur: number | null
  guidance: string
}

const TARGET_FRONT_PCT: Record<ImplementHitchType, number> = {
  three_point_mounted: 45,
  semi_mounted_pulled: 40,
  heavy_drawbar_towed: 35,
}

export function evaluateTractorBallast(input: TractorBallastInput): TractorBallastEvaluation {
  const validHitch = typeof input.hitchType === 'string' && Object.prototype.hasOwnProperty.call(TARGET_FRONT_PCT, input.hitchType)
  const invalid = !validHitch
    || !Number.isFinite(input.enginePowerKw) || input.enginePowerKw <= 0
    || !Number.isFinite(input.currentFrontAxleKg) || input.currentFrontAxleKg <= 0
    || !Number.isFinite(input.currentRearAxleKg) || input.currentRearAxleKg <= 0
    || !Number.isFinite(input.annualHeavyDraftHours) || input.annualHeavyDraftHours < 0

  if (invalid) {
    throw new AssessmentRefusal(validHitch
      ? 'Tractor axle masses, engine power and heavy-draft hours must all be known; weigh each axle on a weighbridge.'
      : `Unknown hitchType "${String(input.hitchType)}"; expected ${IMPLEMENT_HITCH_TYPES.join(', ')}.`)
  }

  const front = input.currentFrontAxleKg
  const rear = input.currentRearAxleKg
  const totalMassKg = Math.round(front + rear)
  const power = input.enginePowerKw
  const rawKgPerKw = (front + rear) / power
  const kgPerKw = Number(rawKgPerKw.toFixed(1))
  const targetKgPerKw = input.hitchType === 'heavy_drawbar_towed' ? 60 : 55
  const targetTotalKg = Math.round(power * targetKgPerKw)

  const rawFrontSharePct = (front / (front + rear)) * 100
  const currentFrontSharePct = Number(rawFrontSharePct.toFixed(1))
  const targetFrontSharePct = TARGET_FRONT_PCT[input.hitchType]
  const targetFrontKg = Math.round(targetTotalKg * (targetFrontSharePct / 100))
  const targetRearKg = targetTotalKg - targetFrontKg

  const imbalancePct = Math.abs(rawFrontSharePct - targetFrontSharePct)
  const excessMassKg = Math.max(0, totalMassKg - targetTotalKg)
  const p = targetFrontSharePct / 100

  // The deltas returned are the change the guidance names, so the two always agree.
  let recommendedFrontBallastDeltaKg = 0
  let recommendedRearBallastDeltaKg = 0
  let status: TractorBallastEvaluation['status'] = 'balanced'
  let guidance = `Axle split (${currentFrontSharePct}% front) and power-to-weight (${kgPerKw} kg/kW) are well balanced for ${input.hitchType}.`

  if (isBelow(rawFrontSharePct, targetFrontSharePct - 4)) {
    status = 'add_front_ballast'
    // Exact incremental front ballast solving (front + dF) / (totalMassKg + dF) = p => dF = (p * totalMassKg - front) / (1 - p)
    recommendedFrontBallastDeltaKg = Math.max(50, Math.round((p * totalMassKg - front) / (1 - p)))
    guidance = `Front axle under-ballasted (${currentFrontSharePct}% vs ${targetFrontSharePct}% target): add ~${recommendedFrontBallastDeltaKg} kg front weight to prevent power-hop and steering loss.`
  }
  else if (isAbove(rawKgPerKw, targetKgPerKw + 10)) {
    status = 'reduce_excess_ballast'
    recommendedFrontBallastDeltaKg = Math.min(0, targetFrontKg - Math.round(front))
    recommendedRearBallastDeltaKg = Math.min(0, targetRearKg - Math.round(rear))
    guidance = `Excess tractor ballast (${kgPerKw} vs ${targetKgPerKw} kg/kW): drop ~${-(recommendedFrontBallastDeltaKg + recommendedRearBallastDeltaKg)} kg wheel/front weights to save fuel and curb soil compaction.`
  }
  else if (isAbove(rawFrontSharePct, targetFrontSharePct + 5)) {
    status = 'rebalance_rear'
    // Removing front weight to reach the target share: (front - dF) / (total - dF) = p.
    const removeFrontKg = Math.max(50, Math.round((front - p * totalMassKg) / (1 - p)))
    const addRearKg = Math.max(50, Math.round(front / p - totalMassKg))
    recommendedFrontBallastDeltaKg = -removeFrontKg
    guidance = `Front axle over-ballasted (${currentFrontSharePct}% vs ${targetFrontSharePct}% target): remove ~${removeFrontKg} kg front suitcase weight (or add ~${addRearKg} kg rear wheel ballast) for optimal 8-12% wheel slip.`
  }
  else if (isBelow(rawKgPerKw, targetKgPerKw - 10)) {
    status = 'add_ballast'
    recommendedFrontBallastDeltaKg = Math.max(0, targetFrontKg - Math.round(front))
    recommendedRearBallastDeltaKg = Math.max(0, targetRearKg - Math.round(rear))
    guidance = `Axle split is right, but the tractor is light for its power (${kgPerKw} vs ${targetKgPerKw} kg/kW): add ~${recommendedFrontBallastDeltaKg} kg front and ~${recommendedRearBallastDeltaKg} kg rear ballast to cut wheel slip.`
  }

  const dieselPrice = input.dieselEurPerLiter !== undefined && Number.isFinite(input.dieselEurPerLiter) && input.dieselEurPerLiter >= 0
    ? input.dieselEurPerLiter
    : null
  // Mis-ballasted heavy tillage wastes ~2.2-4.5 L/h diesel
  const fuelWasteLPerHour = status === 'balanced' ? 0 : Math.min(5.0, 1.5 + imbalancePct * 0.18 + (excessMassKg / 1000) * 0.8)
  const wastedLitres = fuelWasteLPerHour * input.annualHeavyDraftHours
  const estimatedAnnualDieselSavingsEur = wastedLitres === 0 ? 0 : dieselPrice === null ? null : Number((wastedLitres * dieselPrice).toFixed(2))

  return {
    totalMassKg,
    currentFrontSharePct,
    targetFrontSharePct,
    kgPerKw,
    targetKgPerKw,
    recommendedFrontBallastDeltaKg,
    recommendedRearBallastDeltaKg,
    status,
    estimatedAnnualDieselSavingsEur,
    guidance,
  }
}
