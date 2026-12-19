/**
 * EN 12830 / EU Reg. 852/2004 & 853/2004 Reefer Cold-Chain Excursion
 * & Arrhenius Mean Kinetic Temperature (MKT) Guard.
 */

export type ColdChainProduct = 'raw_milk' | 'fresh_meat' | 'frozen_produce' | 'soft_fruit_asparagus'

export interface ColdChainReeferInput {
  product: ColdChainProduct
  tempSamplesC: number[]
  sampleIntervalMinutes: number
}

export interface ColdChainReeferEvaluation {
  status: 'compliant' | 'warning_shelf_life' | 'quarantine_haccp'
  maxAllowedTempC: number
  peakTempC: number
  meanKineticTempC: number
  excursionMinutes: number
  excursionDegreeMinutes: number
  estimatedShelfLifeLossPct: number
  quarantineRequired: boolean
  notes: string[]
}

const MAX_TEMP_LIMIT: Record<ColdChainProduct, number> = {
  raw_milk: 6.0,
  fresh_meat: 4.0,
  frozen_produce: -18.0,
  soft_fruit_asparagus: 2.0,
}

const MIN_TEMP_FLOOR: Record<ColdChainProduct, number> = {
  raw_milk: -0.5,
  fresh_meat: -2.0,
  frozen_produce: -50.0,
  soft_fruit_asparagus: -0.5,
}

const MAX_REEFER_SAMPLES = 10_000

export function evaluateColdChainReefer(input: ColdChainReeferInput): ColdChainReeferEvaluation {
  const knownProduct = Object.prototype.hasOwnProperty.call(MAX_TEMP_LIMIT, input.product)
  const maxAllowedTempC = knownProduct ? MAX_TEMP_LIMIT[input.product] : 2.0
  const minAllowedTempC = knownProduct ? MIN_TEMP_FLOOR[input.product] : 0.0
  const rawSamples = Array.isArray(input.tempSamplesC) ? input.tempSamplesC : []
  const exceedsSampleLimit = rawSamples.length > MAX_REEFER_SAMPLES
  const validInterval = typeof input.sampleIntervalMinutes === 'number' && Number.isFinite(input.sampleIntervalMinutes) && input.sampleIntervalMinutes > 0
  // Enforce physically plausible reefer sensor range [-60, 80] C so -260 C sensor faults never pass as compliant.
  const hasInvalidSample = !exceedsSampleLimit && rawSamples.some(c => typeof c !== 'number' || !Number.isFinite(c) || c < -60 || c > 80)

  if (!knownProduct || rawSamples.length === 0 || exceedsSampleLimit || !validInterval || hasInvalidSample) {
    return {
      status: 'quarantine_haccp',
      maxAllowedTempC,
      peakTempC: Number.NaN,
      meanKineticTempC: Number.NaN,
      excursionMinutes: 0,
      excursionDegreeMinutes: 0,
      estimatedShelfLifeLossPct: 100,
      quarantineRequired: true,
      notes: [
        exceedsSampleLimit
          ? `HACCP fail-closed quarantine: sample count (${rawSamples.length}) exceeds ${MAX_REEFER_SAMPLES} limit; split log before release.`
          : 'HACCP fail-closed quarantine: missing, corrupted, or out-of-range reefer temperature telemetry or unknown product class.',
      ],
    }
  }

  const samples = rawSamples
  const interval = input.sampleIntervalMinutes
  let peakRaw = samples[0]!
  for (let i = 1; i < samples.length; i++) {
    if (samples[i]! > peakRaw)
      peakRaw = samples[i]!
  }
  const peakTempC = Number(peakRaw.toFixed(2))

  // Arrhenius Mean Kinetic Temperature (activation energy dH = 83.144 kJ/mol, R = 8.3144e-3 kJ/mol/K -> dH/R = 10000 K)
  const dhOverR = 10_000
  let expSum = 0
  for (const c of samples)
    expSum += Math.exp(-dhOverR / (c + 273.15))
  const mktK = -dhOverR / Math.log(expSum / samples.length)
  const meanKineticTempC = Number((mktK - 273.15).toFixed(2))

  let excursionMinutes = 0
  let excursionDegreeMinutes = 0
  for (const c of samples) {
    if (c > maxAllowedTempC) {
      excursionMinutes += interval
      excursionDegreeMinutes += (c - maxAllowedTempC) * interval
    }
  }
  excursionDegreeMinutes = Number(excursionDegreeMinutes.toFixed(1))

  const estimatedShelfLifeLossPct = Number(Math.min(100, excursionDegreeMinutes * (input.product === 'raw_milk' || input.product === 'fresh_meat' ? 0.35 : 0.2)).toFixed(1))
  const notes: string[] = []

  let minRaw = samples[0]!
  for (let i = 1; i < samples.length; i++) {
    if (samples[i]! < minRaw)
      minRaw = samples[i]!
  }
  const freezeDamage = input.product !== 'frozen_produce' && minRaw < minAllowedTempC

  const severePeak = peakTempC >= maxAllowedTempC + 4.0
  const quarantineRequired = !Number.isFinite(meanKineticTempC) || freezeDamage || severePeak || excursionDegreeMinutes >= 180 || meanKineticTempC > maxAllowedTempC + 1.5
  let status: ColdChainReeferEvaluation['status'] = 'compliant'

  if (quarantineRequired) {
    status = 'quarantine_haccp'
    if (freezeDamage)
      notes.push(`HACCP chilled-product freeze damage detected (min ${minRaw.toFixed(2)} C < floor ${minAllowedTempC} C): quarantine lot.`)
    else
      notes.push(`HACCP lot quarantine required: peak ${peakTempC} C (max ${maxAllowedTempC} C), ${excursionDegreeMinutes} deg-min excursion, MKT ${meanKineticTempC} C.`)
  }
  else if (excursionMinutes > 0) {
    status = 'warning_shelf_life'
    notes.push(`Minor cold-chain excursion (${excursionMinutes} min, ~${estimatedShelfLifeLossPct}% shelf-life loss): inspect door seals and evaporator defrost cycle.`)
  }

  return {
    status,
    maxAllowedTempC,
    peakTempC,
    meanKineticTempC,
    excursionMinutes,
    excursionDegreeMinutes,
    estimatedShelfLifeLossPct,
    quarantineRequired,
    notes,
  }
}
