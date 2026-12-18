/**
 * EU F-Gas Regulation (EU 2024/573) Farm Milk-Chiller & Cold-Room
 * Refrigerant Charge, Leak-Check Interval & High-GWP Service Ban Guard.
 */

export type RefrigerantType = 'R404A' | 'R449A' | 'R134a' | 'R32' | 'R290_propane' | 'R744_co2' | 'R717_ammonia'

export interface FGasRefrigerantInput {
  refrigerant: RefrigerantType
  chargeKg: number
  hermeticallySealed: boolean
  automaticLeakDetectionInstalled: boolean
  monthsSinceLastLeakCheck: number
  planningVirginRefill: boolean
}

export interface FGasRefrigerantEvaluation {
  gwpValue: number
  co2eTonnes: number
  requiredLeakCheckIntervalMonths: number | null
  leakCheckOverdue: boolean
  virginRefillBannedEu2024573: boolean
  compliant: boolean
  alerts: string[]
}

const GWP_AR6: Record<RefrigerantType, number> = {
  R404A: 3922,
  R449A: 1397,
  R134a: 1430,
  R32: 675,
  R290_propane: 3,
  R744_co2: 1,
  R717_ammonia: 0,
}

export function evaluateFGasCompliance(input: FGasRefrigerantInput): FGasRefrigerantEvaluation {
  const alerts: string[] = []
  const gwpValue = GWP_AR6[input.refrigerant]
  const co2eTonnes = Number(((Math.max(0, input.chargeKg) * gwpValue) / 1000).toFixed(2))

  // EU 2024/573 statutory leak check thresholds: >= 5 t CO2e (10 t if hermetic) -> 12m, >= 50 t -> 6m, >= 500 t -> 3m (doubled if ALD installed)
  let baseInterval: number | null = null
  const minThreshold = input.hermeticallySealed ? 10 : 5
  if (co2eTonnes >= 500) baseInterval = 3
  else if (co2eTonnes >= 50) baseInterval = 6
  else if (co2eTonnes >= minThreshold) baseInterval = 12

  const requiredLeakCheckIntervalMonths = baseInterval !== null
    ? (input.automaticLeakDetectionInstalled ? baseInterval * 2 : baseInterval)
    : null

  const leakCheckOverdue = requiredLeakCheckIntervalMonths !== null && input.monthsSinceLastLeakCheck > requiredLeakCheckIntervalMonths
  if (leakCheckOverdue) {
    alerts.push(`EU 2024/573 F-Gas leak check overdue (${input.monthsSinceLastLeakCheck} mo > ${requiredLeakCheckIntervalMonths} mo for ${co2eTonnes} t CO2e).`)
  }

  // Virgin HFC service refill ban for GWP >= 2500 (e.g. R404A) in stationary refrigeration
  const virginRefillBannedEu2024573 = input.planningVirginRefill && gwpValue >= 2500
  if (virginRefillBannedEu2024573) {
    alerts.push(`EU 2024/573 ban: virgin ${input.refrigerant} (GWP ${gwpValue} >= 2500) service refill prohibited; use reclaimed gas or retrofit to R449A/R290/CO2.`)
  }

  return {
    gwpValue,
    co2eTonnes,
    requiredLeakCheckIntervalMonths,
    leakCheckOverdue,
    virginRefillBannedEu2024573,
    compliant: !leakCheckOverdue && !virginRefillBannedEu2024573,
    alerts,
  }
}
