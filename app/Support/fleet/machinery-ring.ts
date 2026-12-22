import { createHash } from 'node:crypto'
import { AssessmentRefusal } from '../assessment-refusal'

/**
 * Cooperative Machinery-Ring (Maschinenring / KTBL) Cost Settlement & VAT Calculator.
 *
 * Computes standardized cross-holding machinery billing (per-ha, per-hour, per-m^3),
 * diesel surcharge indexing, operator labor, German §24 UStG flat-rate vs. 19% VAT,
 * and emits a SHA-256 verifiable settlement receipt digest.
 */

export const BILLING_UNITS = ['hectare', 'hour', 'cubic_meter'] as const
export const VAT_REGIMES = ['ustg_24_flat_rate', 'standard_19_pct'] as const
export type BillingUnit = typeof BILLING_UNITS[number]
export type VatRegime = typeof VAT_REGIMES[number]

export interface MachineryRingSettlementInput {
  providerHoldingName: string
  recipientHoldingName: string
  machineLabel: string
  unit: BillingUnit
  quantity: number
  ktblBaseRateEur: number
  operatorHours: number
  operatorRateEurPerHour: number
  dieselUsedLiters: number
  dieselEurPerLiter: number
  vatRegime: VatRegime
  flatRateVatPct?: number
  workDateIso: string
}

export interface MachineryRingSettlement {
  machineSubtotalEur: number
  operatorSubtotalEur: number
  fuelSubtotalEur: number
  netTotalEur: number
  vatRatePct: number
  vatAmountEur: number
  grossTotalEur: number
  receiptDigestSha256: string
  summaryLine: string
}

export function computeMachineryRingSettlement(input: MachineryRingSettlementInput): MachineryRingSettlement {
  const { quantity: qty, ktblBaseRateEur: ktblRate, operatorHours: opHours, operatorRateEurPerHour: opRate, dieselUsedLiters: dieselL, dieselEurPerLiter: dieselRate } = input
  // German §24 UStG agricultural flat rate: 7.8 % by statute since 2025, unless the caller knows a later one.
  const flatRateVatPct = input.flatRateVatPct ?? 7.8
  // A figure that cannot be read would drop off the bill as zero.
  if (![qty, ktblRate, opHours, opRate, dieselL, dieselRate, flatRateVatPct].every(v => Number.isFinite(v) && v >= 0))
    throw new AssessmentRefusal('A settlement needs every quantity and rate as a number of zero or more.')
  if (!BILLING_UNITS.includes(input.unit) || !VAT_REGIMES.includes(input.vatRegime))
    throw new AssessmentRefusal('A settlement needs a known billing unit and VAT regime.')

  const machineSubtotalEur = Number((qty * ktblRate).toFixed(2))
  const operatorSubtotalEur = Number((opHours * opRate).toFixed(2))
  const fuelSubtotalEur = Number((dieselL * dieselRate).toFixed(2))
  const netTotalEur = Number((machineSubtotalEur + operatorSubtotalEur + fuelSubtotalEur).toFixed(2))

  const vatRatePct = input.vatRegime === 'ustg_24_flat_rate' ? flatRateVatPct : 19
  const vatAmountEur = Number((netTotalEur * (vatRatePct / 100)).toFixed(2))
  const grossTotalEur = Number((netTotalEur + vatAmountEur).toFixed(2))

  const receiptDigestSha256 = createHash('sha256')
    .update(JSON.stringify({
      provider: input.providerHoldingName.trim(),
      recipient: input.recipientHoldingName.trim(),
      machine: input.machineLabel.trim(),
      unit: input.unit,
      qty,
      ktblBaseRateEur: ktblRate,
      machineSubtotalEur,
      operatorHours: opHours,
      operatorRateEurPerHour: opRate,
      operatorSubtotalEur,
      dieselUsedLiters: dieselL,
      dieselEurPerLiter: dieselRate,
      fuelSubtotalEur,
      netTotalEur,
      vatRegime: input.vatRegime,
      vatRatePct,
      vatAmountEur,
      grossTotalEur,
      workDateIso: input.workDateIso,
    }))
    .digest('hex')

  return {
    machineSubtotalEur,
    operatorSubtotalEur,
    fuelSubtotalEur,
    netTotalEur,
    vatRatePct,
    vatAmountEur,
    grossTotalEur,
    receiptDigestSha256,
    summaryLine: `${input.machineLabel} (${qty} ${input.unit}) from ${input.providerHoldingName} to ${input.recipientHoldingName}: EUR ${grossTotalEur.toFixed(2)} incl. ${vatRatePct}% VAT`,
  }
}
