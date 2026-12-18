import { createHash } from 'node:crypto'

/**
 * Parametric Weather-Index Insurance Payout Monitor (Drought, Heatwave, Excess Rain).
 */

export interface ParametricPolicyInput {
  policyNumber: string
  insuredHectares: number
  sumInsuredEurPerHa: number
  seasonalRainMm: number
  baseline30YrRainMm: number
  floweringHeatDaysAbove32C: number
}

export interface ParametricPayoutVerdict {
  policyNumber: string
  rainfallDeficitPct: number
  droughtTriggered: boolean
  heatwaveTriggered: boolean
  payoutRatePct: number
  estimatedPayoutEur: number
  triggerCertificateSha256: string
  summary: string
}

export function evaluateParametricInsurance(input: ParametricPolicyInput): ParametricPayoutVerdict {
  const ha = Math.max(1, Number(input.insuredHectares))
  const sumHa = Math.max(100, Number(input.sumInsuredEurPerHa))
  const baseRain = Math.max(10, Number(input.baseline30YrRainMm))
  const actualRain = Math.max(0, Number(input.seasonalRainMm))
  const heatDays = Math.max(0, Math.floor(Number(input.floweringHeatDaysAbove32C)))

  const rainfallDeficitPct = Number(Math.max(0, ((baseRain - actualRain) / baseRain) * 100).toFixed(1))
  const droughtTriggered = rainfallDeficitPct >= 35
  const heatwaveTriggered = heatDays >= 6

  let payoutRatePct = 0
  if (droughtTriggered)
    payoutRatePct += Math.min(60, Math.round((rainfallDeficitPct - 30) * 1.5))
  if (heatwaveTriggered)
    payoutRatePct += Math.min(40, (heatDays - 5) * 6)
  payoutRatePct = Math.min(100, payoutRatePct)

  const estimatedPayoutEur = Number((ha * sumHa * (payoutRatePct / 100)).toFixed(2))
  const summary = payoutRatePct > 0
    ? `Parametric trigger active (${payoutRatePct}% payout = EUR ${estimatedPayoutEur}) due to ${[droughtTriggered ? `${rainfallDeficitPct}% drought deficit` : '', heatwaveTriggered ? `${heatDays} flowering heat days >= 32 C` : ''].filter(Boolean).join(' + ')}.`
    : `No parametric index trigger reached (${rainfallDeficitPct}% rain deficit, ${heatDays} heat day(s)).`

  const body = {
    policyNumber: input.policyNumber.trim().slice(0, 64),
    rainfallDeficitPct,
    droughtTriggered,
    heatwaveTriggered,
    payoutRatePct,
    estimatedPayoutEur,
    summary,
  }
  return { ...body, triggerCertificateSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}
