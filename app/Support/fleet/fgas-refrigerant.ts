/**
 * EU F-Gas Regulation (EU 2024/573) Farm Milk-Chiller & Cold-Room
 * Refrigerant Charge, Leak-Check Interval, Mandatory ALD (>= 500 t CO2e) & High-GWP Service Ban Guard.
 */

import { isBelow, roundDown } from '../limits'

export const REFRIGERANT_TYPES = ['R404A', 'R449A', 'R134a', 'R32', 'R290_propane', 'R744_co2', 'R717_ammonia'] as const

export type RefrigerantType = typeof REFRIGERANT_TYPES[number]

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
  automaticLeakDetectionRequired: boolean
  virginRefillBannedEu2024573: boolean
  compliant: boolean
  alerts: string[]
}

/**
 * Global warming potentials as Regulation (EU) 2024/573 sets them for CO2e
 * thresholds: the IPCC AR4 values of Annex I for HFCs and their blends
 * (a blend is the weighted sum of its components), and Annex VI for
 * hydrocarbons and other substances (propane 0.02, CO2 1, ammonia 0). They
 * are not AR6 values, which would give other thresholds.
 */
const GWP_EU_2024_573: Record<RefrigerantType, number> = {
  R404A: 3922,
  R449A: 1396,
  R134a: 1430,
  R32: 675,
  R290_propane: 0.02,
  R744_co2: 1,
  R717_ammonia: 0,
}

const NATURAL_REFRIGERANTS = new Set<RefrigerantType>(['R290_propane', 'R744_co2', 'R717_ammonia'])

export function evaluateFGasCompliance(input: FGasRefrigerantInput): FGasRefrigerantEvaluation {
  const alerts: string[] = []
  const knownRefrigerant = typeof input.refrigerant === 'string' && Object.prototype.hasOwnProperty.call(GWP_EU_2024_573, input.refrigerant)
  const validCharge = typeof input.chargeKg === 'number' && Number.isFinite(input.chargeKg) && input.chargeKg >= 0
  const validMonths = typeof input.monthsSinceLastLeakCheck === 'number' && Number.isFinite(input.monthsSinceLastLeakCheck) && input.monthsSinceLastLeakCheck >= 0

  const answered = [input.hermeticallySealed, input.automaticLeakDetectionInstalled, input.planningVirginRefill].every(v => typeof v === 'boolean')

  if (!knownRefrigerant || !validCharge || !validMonths || !answered) {
    return {
      gwpValue: 0,
      co2eTonnes: 0,
      requiredLeakCheckIntervalMonths: 3,
      leakCheckOverdue: true,
      automaticLeakDetectionRequired: false,
      virginRefillBannedEu2024573: false,
      compliant: false,
      alerts: [
        !knownRefrigerant
          ? `Unknown or unsupported refrigerant "${String(input.refrigerant)}"; EU 2024/573 compliance check failed closed.`
          : 'Missing, non-finite or negative chargeKg, monthsSinceLastLeakCheck or equipment answer; EU 2024/573 compliance check failed closed.',
      ],
    }
  }

  const gwpValue = GWP_EU_2024_573[input.refrigerant]
  const co2e = (input.chargeKg * gwpValue) / 1000
  // A duty starts at its threshold, so the figure is cut rather than rounded up to one it has not reached.
  const co2eTonnes = roundDown(co2e, 2)
  const isNatural = NATURAL_REFRIGERANTS.has(input.refrigerant)

  // Natural refrigerants (R290, R744, R717) are exempt from Annex I fluorinated F-gas leak cadences
  let baseInterval: number | null = null
  if (!isNatural) {
    const minThreshold = input.hermeticallySealed ? 10 : 5
    if (!isBelow(co2e, 500)) baseInterval = 3
    else if (!isBelow(co2e, 50)) baseInterval = 6
    else if (!isBelow(co2e, minThreshold)) baseInterval = 12
  }

  const automaticLeakDetectionRequired = !isNatural && !isBelow(co2e, 500)
  const aldMissing = automaticLeakDetectionRequired && !input.automaticLeakDetectionInstalled
  if (aldMissing) {
    alerts.push(`EU 2024/573 Art. 6 mandate: stationary equipment >= 500 t CO2e (${co2eTonnes} t CO2e) requires an installed Automatic Leak Detection (ALD) system.`)
  }

  const requiredLeakCheckIntervalMonths = baseInterval !== null
    ? (input.automaticLeakDetectionInstalled ? baseInterval * 2 : baseInterval)
    : null

  const leakCheckOverdue = requiredLeakCheckIntervalMonths !== null && input.monthsSinceLastLeakCheck > requiredLeakCheckIntervalMonths
  if (leakCheckOverdue) {
    alerts.push(`EU 2024/573 F-Gas leak check overdue (${input.monthsSinceLastLeakCheck} mo > ${requiredLeakCheckIntervalMonths} mo for ${co2eTonnes} t CO2e).`)
  }

  // Virgin HFC service refill ban for GWP >= 2500 (e.g. R404A) in stationary refrigeration
  const virginRefillBannedEu2024573 = !isNatural && input.planningVirginRefill && gwpValue >= 2500
  if (virginRefillBannedEu2024573) {
    alerts.push(`EU 2024/573 ban: virgin ${input.refrigerant} (GWP ${gwpValue} >= 2500) service refill prohibited; use reclaimed gas or retrofit to R449A/R290/CO2.`)
  }

  return {
    gwpValue,
    co2eTonnes,
    requiredLeakCheckIntervalMonths,
    leakCheckOverdue,
    automaticLeakDetectionRequired,
    virginRefillBannedEu2024573,
    compliant: !leakCheckOverdue && !virginRefillBannedEu2024573 && !aldMissing,
    alerts,
  }
}
