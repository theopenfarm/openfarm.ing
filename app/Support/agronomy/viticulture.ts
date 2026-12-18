/**
 * Viticulture Precision Harvest Readiness (°Oechsle / Praedikatswein)
 * & Downy Mildew (Peronospora / Plasmopara viticola) Risk Engine.
 */

export interface ViticultureInput {
  vineyardName: string
  grapeVariety: string
  mustWeightOechsle: number
  titratableAcidityGL: number
  rainfall24hMm: number
  nightMinTempC: number
  leafWetnessHours: number
}

export interface ViticultureVerdict {
  vineyardName: string
  praedikatTier: 'unripe_wait' | 'qualitaetswein' | 'kabinett' | 'spaetlese' | 'auslese_plus'
  sugarAcidRatio: number
  peronosporaRisk: 'low' | 'moderate' | 'high_infection_window'
  advisories: string[]
}

export function evaluateViticultureStatus(input: ViticultureInput): ViticultureVerdict {
  const rawOe = Number(input.mustWeightOechsle)
  const rawAcid = Number(input.titratableAcidityGL)
  const rawRain = Number(input.rainfall24hMm)
  const rawTemp = Number(input.nightMinTempC)
  const rawWet = Number(input.leafWetnessHours)
  const safeVineyard = typeof input.vineyardName === 'string' && input.vineyardName.trim()
    ? input.vineyardName.trim().slice(0, 120)
    : 'Vineyard'
  const safeVariety = typeof input.grapeVariety === 'string' && input.grapeVariety.trim()
    ? input.grapeVariety.trim().slice(0, 80)
    : 'Grape'

  if (
    !Number.isFinite(rawOe) || rawOe < 0
    || !Number.isFinite(rawAcid) || rawAcid <= 0
    || !Number.isFinite(rawRain) || rawRain < 0
    || !Number.isFinite(rawTemp)
    || !Number.isFinite(rawWet) || rawWet < 0
  ) {
    return {
      vineyardName: safeVineyard,
      praedikatTier: 'unripe_wait',
      sugarAcidRatio: 0,
      peronosporaRisk: 'high_infection_window',
      advisories: ['Invalid vineyard weather or must telemetry: inspect sensor feed and verify Peronospora canopy protection manually.'],
    }
  }

  const oe = Math.max(0, rawOe)
  const acid = Math.max(1, rawAcid)

  let praedikatTier: ViticultureVerdict['praedikatTier'] = 'unripe_wait'
  if (oe >= 95)
    praedikatTier = 'auslese_plus'
  else if (oe >= 85)
    praedikatTier = 'spaetlese'
  else if (oe >= 73)
    praedikatTier = 'kabinett'
  else if (oe >= 60)
    praedikatTier = 'qualitaetswein'

  // Classic 10-10-24 Peronospora (Plasmopara viticola) rule: >= 10 mm rain, >= 10 C night temp, prolonged leaf wetness.
  let peronosporaRisk: ViticultureVerdict['peronosporaRisk'] = 'low'
  if (rawRain >= 10 && rawTemp >= 10 && rawWet >= 8)
    peronosporaRisk = 'high_infection_window'
  else if (rawRain >= 5 && rawTemp >= 10)
    peronosporaRisk = 'moderate'

  const advisories: string[] = []
  if (peronosporaRisk === 'high_infection_window')
    advisories.push(`High Peronospora (downy mildew) infection window (${rawRain} mm rain, ${rawTemp} C night): verify protective cover immediately.`)
  advisories.push(`${safeVariety} at ${oe} deg Oe / ${acid} g/L acid qualifies for ${praedikatTier.replace(/_/g, ' ')}.`)

  return {
    vineyardName: safeVineyard,
    praedikatTier,
    sugarAcidRatio: Number((oe / acid).toFixed(1)),
    peronosporaRisk,
    advisories,
  }
}
