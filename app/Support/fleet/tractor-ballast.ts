/**
 * Tractor Axle Ballast, Front/Rear Static Weight-Split & Draft-Force Slip Optimizer.
 */

export type ImplementHitchType = 'three_point_mounted' | 'semi_mounted_pulled' | 'heavy_drawbar_towed'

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
  status: 'balanced' | 'add_front_ballast' | 'reduce_excess_ballast' | 'rebalance_rear'
  estimatedAnnualDieselSavingsEur: number
  guidance: string
}

const TARGET_FRONT_PCT: Record<ImplementHitchType, number> = {
  three_point_mounted: 45,
  semi_mounted_pulled: 40,
  heavy_drawbar_towed: 35,
}

export function evaluateTractorBallast(input: TractorBallastInput): TractorBallastEvaluation {
  const front = Math.max(500, input.currentFrontAxleKg)
  const rear = Math.max(500, input.currentRearAxleKg)
  const totalMassKg = Math.round(front + rear)
  const power = Math.max(30, input.enginePowerKw)
  const kgPerKw = Number((totalMassKg / power).toFixed(1))
  const targetKgPerKw = input.hitchType === 'heavy_drawbar_towed' ? 60 : 55
  const targetTotalKg = Math.round(power * targetKgPerKw)

  const currentFrontSharePct = Number(((front / totalMassKg) * 100).toFixed(1))
  const targetFrontSharePct = TARGET_FRONT_PCT[input.hitchType]
  const targetFrontKg = Math.round(targetTotalKg * (targetFrontSharePct / 100))
  const targetRearKg = targetTotalKg - targetFrontKg

  const recommendedFrontBallastDeltaKg = targetFrontKg - Math.round(front)
  const recommendedRearBallastDeltaKg = targetRearKg - Math.round(rear)

  const imbalancePct = Math.abs(currentFrontSharePct - targetFrontSharePct)
  const excessMassKg = Math.max(0, totalMassKg - targetTotalKg)

  let status: TractorBallastEvaluation['status'] = 'balanced'
  let guidance = `Axle split (${currentFrontSharePct}% front) and power-to-weight (${kgPerKw} kg/kW) are well balanced for ${input.hitchType}.`

  if (currentFrontSharePct < targetFrontSharePct - 4) {
    status = 'add_front_ballast'
    guidance = `Front axle under-ballasted (${currentFrontSharePct}% vs ${targetFrontSharePct}% target): add ~${Math.max(200, recommendedFrontBallastDeltaKg)} kg front weight to prevent power-hop and steering loss.`
  }
  else if (kgPerKw > targetKgPerKw + 10) {
    status = 'reduce_excess_ballast'
    guidance = `Excess tractor ballast (${kgPerKw} vs ${targetKgPerKw} kg/kW): drop ~${excessMassKg} kg wheel weights to save fuel and curb soil compaction.`
  }
  else if (imbalancePct > 5) {
    status = 'rebalance_rear'
    guidance = `Rebalance front/rear weights toward ${targetFrontSharePct}/${100 - targetFrontSharePct} split for optimal 8-12% wheel slip.`
  }

  // Mis-ballasted heavy tillage wastes ~2.2-4.5 L/h diesel
  const fuelWasteLPerHour = status === 'balanced' ? 0 : Math.min(5.0, 1.5 + imbalancePct * 0.18 + (excessMassKg / 1000) * 0.8)
  const estimatedAnnualDieselSavingsEur = Number(
    (fuelWasteLPerHour * Math.max(0, input.annualHeavyDraftHours) * (input.dieselEurPerLiter ?? 1.55)).toFixed(2),
  )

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
