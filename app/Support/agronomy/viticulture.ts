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
  praedikatTier: 'not_assessed' | 'unripe_wait' | 'qualitaetswein' | 'kabinett' | 'spaetlese' | 'auslese_plus'
  sugarAcidRatio: number | null
  peronosporaRisk: 'not_assessed' | 'low' | 'moderate' | 'high_infection_window'
  advisories: string[]
}

export function evaluateViticultureStatus(input: ViticultureInput): ViticultureVerdict {
  const { mustWeightOechsle: oe, titratableAcidityGL: acid, rainfall24hMm: rain, nightMinTempC: nightTemp, leafWetnessHours: wetHours } = input
  const safeVineyard = typeof input.vineyardName === 'string' && input.vineyardName.trim()
    ? input.vineyardName.trim().slice(0, 120)
    : 'Vineyard'
  const safeVariety = typeof input.grapeVariety === 'string' && input.grapeVariety.trim()
    ? input.grapeVariety.trim().slice(0, 80)
    : 'Grape'

  if (
    !Number.isFinite(oe) || oe < 0
    || !Number.isFinite(acid) || acid <= 0
    || !Number.isFinite(rain) || rain < 0
    || !Number.isFinite(nightTemp)
    || !Number.isFinite(wetHours) || wetHours < 0
  ) {
    return {
      vineyardName: safeVineyard,
      praedikatTier: 'not_assessed',
      sugarAcidRatio: null,
      peronosporaRisk: 'not_assessed',
      advisories: ['Not assessed: a must or weather reading is missing or cannot be read. Check the canopy for Peronospora yourself.'],
    }
  }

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
  if (rain >= 10 && nightTemp >= 10 && wetHours >= 8)
    peronosporaRisk = 'high_infection_window'
  else if (rain >= 5 && nightTemp >= 10)
    peronosporaRisk = 'moderate'

  const advisories: string[] = []
  if (peronosporaRisk === 'high_infection_window')
    advisories.push(`High Peronospora (downy mildew) infection window (${rain} mm rain, ${nightTemp} C night): verify protective cover immediately.`)
  advisories.push(`${safeVariety} at ${oe} deg Oe / ${acid} g/L acid qualifies for ${praedikatTier.replace(/_/g, ' ')}.`)

  return {
    vineyardName: safeVineyard,
    praedikatTier,
    sugarAcidRatio: Number((oe / acid).toFixed(1)),
    peronosporaRisk,
    advisories,
  }
}
