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
  status: 'balanced' | 'add_front_ballast' | 'add_ballast' | 'reduce_excess_ballast' | 'rebalance_rear'
  estimatedAnnualDieselSavingsEur: number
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
    return {
      totalMassKg: 0,
      currentFrontSharePct: 0,
      targetFrontSharePct: 40,
      kgPerKw: 0,
      targetKgPerKw: 55,
      recommendedFrontBallastDeltaKg: 0,
      recommendedRearBallastDeltaKg: 0,
      status: 'rebalance_rear',
      estimatedAnnualDieselSavingsEur: 0,
      guidance: !validHitch
        ? `Unknown hitchType "${String(input.hitchType)}"; expected three_point_mounted, semi_mounted_pulled, or heavy_drawbar_towed.`
        : 'Invalid tractor axle mass or engine power telemetry; verify weighbridge axle loads.',
    }
  }

  const front = input.currentFrontAxleKg
  const rear = input.currentRearAxleKg
  const totalMassKg = Math.round(front + rear)
  const power = input.enginePowerKw
  const kgPerKw = Number((totalMassKg / power).toFixed(1))
  const targetKgPerKw = input.hitchType === 'heavy_drawbar_towed' ? 60 : 55
  const targetTotalKg = Math.round(power * targetKgPerKw)

  const currentFrontSharePct = Number(((front / totalMassKg) * 100).toFixed(1))
  const targetFrontSharePct = TARGET_FRONT_PCT[input.hitchType]
  const targetFrontKg = Math.round(targetTotalKg * (targetFrontSharePct / 100))
  const targetRearKg = targetTotalKg - targetFrontKg

  const imbalancePct = Math.abs(currentFrontSharePct - targetFrontSharePct)
  const excessMassKg = Math.max(0, totalMassKg - targetTotalKg)
  const p = targetFrontSharePct / 100

  // The deltas returned are the change the guidance names, so the two always agree.
  let recommendedFrontBallastDeltaKg = 0
  let recommendedRearBallastDeltaKg = 0
  let status: TractorBallastEvaluation['status'] = 'balanced'
  let guidance = `Axle split (${currentFrontSharePct}% front) and power-to-weight (${kgPerKw} kg/kW) are well balanced for ${input.hitchType}.`

  if (currentFrontSharePct < targetFrontSharePct - 4) {
    status = 'add_front_ballast'
    // Exact incremental front ballast solving (front + dF) / (totalMassKg + dF) = p => dF = (p * totalMassKg - front) / (1 - p)
    recommendedFrontBallastDeltaKg = Math.max(50, Math.round((p * totalMassKg - front) / (1 - p)))
    guidance = `Front axle under-ballasted (${currentFrontSharePct}% vs ${targetFrontSharePct}% target): add ~${recommendedFrontBallastDeltaKg} kg front weight to prevent power-hop and steering loss.`
  }
  else if (kgPerKw > targetKgPerKw + 10) {
    status = 'reduce_excess_ballast'
    recommendedFrontBallastDeltaKg = Math.min(0, targetFrontKg - Math.round(front))
    recommendedRearBallastDeltaKg = Math.min(0, targetRearKg - Math.round(rear))
    guidance = `Excess tractor ballast (${kgPerKw} vs ${targetKgPerKw} kg/kW): drop ~${-(recommendedFrontBallastDeltaKg + recommendedRearBallastDeltaKg)} kg wheel/front weights to save fuel and curb soil compaction.`
  }
  else if (currentFrontSharePct > targetFrontSharePct + 5) {
    status = 'rebalance_rear'
    // Removing front weight to reach the target share: (front - dF) / (total - dF) = p.
    const removeFrontKg = Math.max(50, Math.round((front - p * totalMassKg) / (1 - p)))
    const addRearKg = Math.max(50, Math.round(front / p - totalMassKg))
    recommendedFrontBallastDeltaKg = -removeFrontKg
    guidance = `Front axle over-ballasted (${currentFrontSharePct}% vs ${targetFrontSharePct}% target): remove ~${removeFrontKg} kg front suitcase weight (or add ~${addRearKg} kg rear wheel ballast) for optimal 8-12% wheel slip.`
  }
  else if (kgPerKw < targetKgPerKw - 10) {
    status = 'add_ballast'
    recommendedFrontBallastDeltaKg = Math.max(0, targetFrontKg - Math.round(front))
    recommendedRearBallastDeltaKg = Math.max(0, targetRearKg - Math.round(rear))
    guidance = `Axle split is right, but the tractor is light for its power (${kgPerKw} vs ${targetKgPerKw} kg/kW): add ~${recommendedFrontBallastDeltaKg} kg front and ~${recommendedRearBallastDeltaKg} kg rear ballast to cut wheel slip.`
  }

  const dieselPrice = input.dieselEurPerLiter !== undefined && Number.isFinite(input.dieselEurPerLiter) && input.dieselEurPerLiter >= 0
    ? input.dieselEurPerLiter
    : 1.55
  // Mis-ballasted heavy tillage wastes ~2.2-4.5 L/h diesel
  const fuelWasteLPerHour = status === 'balanced' ? 0 : Math.min(5.0, 1.5 + imbalancePct * 0.18 + (excessMassKg / 1000) * 0.8)
  const estimatedAnnualDieselSavingsEur = Number(
    (fuelWasteLPerHour * input.annualHeavyDraftHours * dieselPrice).toFixed(2),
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
