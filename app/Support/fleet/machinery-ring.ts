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
  const safePos = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0)
  const qty = safePos(input.quantity)
  const ktblRate = safePos(input.ktblBaseRateEur)
  const opHours = safePos(input.operatorHours)
  const opRate = safePos(input.operatorRateEurPerHour)
  const dieselL = safePos(input.dieselUsedLiters)
  const dieselRate = safePos(input.dieselEurPerLiter)

  const machineSubtotalEur = Number((qty * ktblRate).toFixed(2))
  const operatorSubtotalEur = Number((opHours * opRate).toFixed(2))
  const fuelSubtotalEur = Number((dieselL * dieselRate).toFixed(2))
  const netTotalEur = Number((machineSubtotalEur + operatorSubtotalEur + fuelSubtotalEur).toFixed(2))

  // German §24 UStG agricultural flat-rate (2025/2026 statutory 7.8%, configurable) vs standard 19% VAT
  const rawFlat = input.flatRateVatPct ?? 7.8
  const vatRatePct = input.vatRegime === 'ustg_24_flat_rate'
    ? (Number.isFinite(rawFlat) ? Math.max(0, Math.min(30, rawFlat)) : 7.8)
    : 19.0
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
