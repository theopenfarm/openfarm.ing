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
  /** False when the figures were refused; nothing is certified then. */
  valid: boolean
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
  const rawHa = Number(input.insuredHectares)
  const rawSumHa = Number(input.sumInsuredEurPerHa)
  const rawBaseRain = Number(input.baseline30YrRainMm)
  const rawActualRain = Number(input.seasonalRainMm)
  const rawHeatDays = Number(input.floweringHeatDaysAbove32C)
  const safePolicy = typeof input.policyNumber === 'string' ? input.policyNumber.trim().slice(0, 64) : ''

  // Every figure is certified as given: a bad one is refused, never rounded up to a plausible one.
  if (
    !safePolicy
    || !Number.isFinite(rawHa) || rawHa <= 0
    || !Number.isFinite(rawSumHa) || rawSumHa <= 0
    || !Number.isFinite(rawBaseRain) || rawBaseRain <= 0
    || !Number.isFinite(rawActualRain) || rawActualRain < 0
    || !Number.isInteger(rawHeatDays) || rawHeatDays < 0
  ) {
    const body = {
      policyNumber: safePolicy,
      rainfallDeficitPct: 0,
      droughtTriggered: false,
      heatwaveTriggered: false,
      payoutRatePct: 0,
      estimatedPayoutEur: 0,
      summary: 'Invalid policy or weather figures: a policy number, positive hectares, sum insured and baseline rain, non-negative rain and a whole number of heat days are required before a trigger is certified.',
    }
    return { valid: false, ...body, triggerCertificateSha256: '' }
  }

  const ha = rawHa
  const sumHa = rawSumHa
  const baseRain = rawBaseRain
  const actualRain = rawActualRain
  const heatDays = rawHeatDays

  // The trigger compares the deficit itself, not its rounded figure: 34.96 % is below 35 %.
  // The tolerance only absorbs binary rounding, so 143 of 220 mm is still exactly 35 %.
  const deficitPct = Math.max(0, ((baseRain - actualRain) / baseRain) * 100)
  const droughtTriggered = deficitPct >= 35 - 1e-9
  const rainfallDeficitPct = Number(deficitPct.toFixed(2))
  const heatwaveTriggered = heatDays >= 6

  let payoutRatePct = 0
  if (droughtTriggered)
    payoutRatePct += Math.min(60, Math.round((deficitPct - 30) * 1.5))
  if (heatwaveTriggered)
    payoutRatePct += Math.min(40, (heatDays - 5) * 6)
  payoutRatePct = Math.min(100, payoutRatePct)

  const estimatedPayoutEur = Number((ha * sumHa * (payoutRatePct / 100)).toFixed(2))
  const summary = payoutRatePct > 0
    ? `Parametric trigger active (${payoutRatePct}% payout = EUR ${estimatedPayoutEur}) due to ${[droughtTriggered ? `${rainfallDeficitPct}% drought deficit` : '', heatwaveTriggered ? `${heatDays} flowering heat days >= 32 C` : ''].filter(Boolean).join(' + ')}.`
    : `No parametric index trigger reached (${rainfallDeficitPct}% rain deficit, ${heatDays} heat day(s)).`

  const body = {
    policyNumber: safePolicy,
    rainfallDeficitPct,
    droughtTriggered,
    heatwaveTriggered,
    payoutRatePct,
    estimatedPayoutEur,
    summary,
  }
  return { valid: true, ...body, triggerCertificateSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
}
