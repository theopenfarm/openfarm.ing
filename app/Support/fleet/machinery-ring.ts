import { createHash } from 'node:crypto'

/**
 * Cooperative Machinery-Ring (Maschinenring / KTBL) Cost Settlement & VAT Calculator.
 *
 * Computes standardized cross-holding machinery billing (per-ha, per-hour, per-m^3),
 * diesel surcharge indexing, operator labor, German §24 UStG flat-rate vs. 19% VAT,
 * and emits a SHA-256 verifiable settlement receipt digest.
 */

export type BillingUnit = 'hectare' | 'hour' | 'cubic_meter'
export type VatRegime = 'ustg_24_flat_rate' | 'standard_19_pct'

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
  const qty = Math.max(0, input.quantity)
  const machineSubtotalEur = Number((qty * Math.max(0, input.ktblBaseRateEur)).toFixed(2))
  const operatorSubtotalEur = Number((Math.max(0, input.operatorHours) * Math.max(0, input.operatorRateEurPerHour)).toFixed(2))
  const fuelSubtotalEur = Number((Math.max(0, input.dieselUsedLiters) * Math.max(0, input.dieselEurPerLiter)).toFixed(2))
  const netTotalEur = Number((machineSubtotalEur + operatorSubtotalEur + fuelSubtotalEur).toFixed(2))

  // German §24 UStG agricultural flat-rate (2025/2026 statutory 7.8%, configurable) vs standard 19% VAT
  const vatRatePct = input.vatRegime === 'ustg_24_flat_rate' ? (input.flatRateVatPct ?? 7.8) : 19.0
  const vatAmountEur = Number((netTotalEur * (vatRatePct / 100)).toFixed(2))
  const grossTotalEur = Number((netTotalEur + vatAmountEur).toFixed(2))

  const receiptDigestSha256 = createHash('sha256')
    .update(JSON.stringify({
      provider: input.providerHoldingName.trim(),
      recipient: input.recipientHoldingName.trim(),
      machine: input.machineLabel.trim(),
      unit: input.unit,
      qty,
      netTotalEur,
      vatRatePct,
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
