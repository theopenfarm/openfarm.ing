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
  const oe = Math.max(0, Number(input.mustWeightOechsle))
  const acid = Math.max(1, Number(input.titratableAcidityGL))

  let praedikatTier: ViticultureVerdict['praedikatTier'] = 'unripe_wait'
  if (oe >= 95)
    praedikatTier = 'auslese_plus'
  else if (oe >= 85)
    praedikatTier = 'spaetlese'
  else if (oe >= 73)
    praedikatTier = 'kabinett'
  else if (oe >= 60)
    praedikatTier = 'qualitaetswein'

  // Classic 10-10-24 Peronospora rule: >= 10 mm rain, >= 10 C night temp, prolonged leaf wetness.
  let peronosporaRisk: ViticultureVerdict['peronosporaRisk'] = 'low'
  if (input.rainfall24hMm >= 10 && input.nightMinTempC >= 11 && input.leafWetnessHours >= 8)
    peronosporaRisk = 'high_infection_window'
  else if (input.rainfall24hMm >= 5 && input.nightMinTempC >= 10)
    peronosporaRisk = 'moderate'

  const advisories: string[] = []
  if (peronosporaRisk === 'high_infection_window')
    advisories.push(`High Peronospora (downy mildew) infection window (${input.rainfall24hMm} mm rain, ${input.nightMinTempC} C night): verify protective cover immediately.`)
  advisories.push(`${input.grapeVariety} at ${oe} deg Oe / ${acid} g/L acid qualifies for ${praedikatTier.replace(/_/g, ' ')}.`)

  return {
    vineyardName: input.vineyardName.trim().slice(0, 120),
    praedikatTier,
    sugarAcidRatio: Number((oe / acid).toFixed(1)),
    peronosporaRisk,
    advisories,
  }
}
