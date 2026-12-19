/**
 * Subsoil Gypsum (CaSO4) & Variable-Rate Lime Acidity / Sodicity Prescription.
 */

export interface GypsumLimeInput {
  soilTexture: 'sand' | 'loam' | 'clay'
  subsoilPh: number
  exchangeableSodiumPct: number // ESP %
  caToMgRatio: number
  cecMeqPer100g: number
}

export interface GypsumLimeEvaluation {
  aluminumToxicityRisk: boolean
  sodicityDispersionRisk: boolean
  recommendedProduct: 'none' | 'agricultural_gypsum_caso4' | 'dolomitic_lime_camg' | 'calcitic_lime_caco3' | 'burnt_lime_cao'
  recommendedDoseKgPerHa: number
  advisories: string[]
}

const VALID_SOIL_TEXTURES = new Set<GypsumLimeInput['soilTexture']>(['sand', 'loam', 'clay'])

// Neutralizing value (CaO-equivalent fraction) of agricultural lime products.
const LIME_CAO_EQUIVALENT: Record<'burnt_lime_cao' | 'calcitic_lime_caco3' | 'dolomitic_lime_camg', number> = {
  burnt_lime_cao: 0.90,
  calcitic_lime_caco3: 0.55,
  dolomitic_lime_camg: 0.52,
}

export function evaluateGypsumLime(input: GypsumLimeInput): GypsumLimeEvaluation {
  const advisories: string[] = []
  const validTexture = VALID_SOIL_TEXTURES.has(input.soilTexture)
  const invalid = !validTexture
    || !Number.isFinite(input.subsoilPh) || input.subsoilPh <= 0 || input.subsoilPh > 14
    || !Number.isFinite(input.exchangeableSodiumPct) || input.exchangeableSodiumPct < 0 || input.exchangeableSodiumPct > 100
    || !Number.isFinite(input.caToMgRatio) || input.caToMgRatio <= 0
    || !Number.isFinite(input.cecMeqPer100g) || input.cecMeqPer100g <= 0

  if (invalid) {
    return {
      aluminumToxicityRisk: false,
      sodicityDispersionRisk: false,
      recommendedProduct: 'none',
      recommendedDoseKgPerHa: 0,
      advisories: ['Non-finite or out-of-range soil lab metrics or unrecognized soilTexture (sand/loam/clay); verify lab values before prescribing lime or gypsum.'],
    }
  }

  const aluminumToxicityRisk = input.subsoilPh < 5.0
  const sodicityDispersionRisk = input.exchangeableSodiumPct > 6.0

  let recommendedProduct: GypsumLimeEvaluation['recommendedProduct'] = 'none'
  let recommendedDoseKgPerHa = 0

  // Evaluate sodicity and subsoil Al toxicity independently so co-occurring risks are never masked.
  if (sodicityDispersionRisk) {
    recommendedProduct = 'agricultural_gypsum_caso4'
    const excessEsp = Math.max(1, input.exchangeableSodiumPct - 4)
    recommendedDoseKgPerHa = Math.round(excessEsp * Math.max(5, input.cecMeqPer100g) * 32)
    advisories.push(`Sodic soil crusting/dispersion risk (ESP ${input.exchangeableSodiumPct}% > 6%): apply ${recommendedDoseKgPerHa} kg/ha CaSO4 gypsum to flocculate clay without raising pH.`)
  }

  if (aluminumToxicityRisk) {
    const limeProduct: 'dolomitic_lime_camg' | 'burnt_lime_cao' | 'calcitic_lime_caco3' = input.caToMgRatio > 9
      ? 'dolomitic_lime_camg'
      : (input.soilTexture === 'clay' ? 'burnt_lime_cao' : 'calcitic_lime_caco3')
    const phDeficit = Math.max(0.2, 5.8 - input.subsoilPh)
    // Target CaO-equivalent kg/ha per pH unit by texture, converted to bulk product via neutralizing value.
    const caoPerPhUnit = input.soilTexture === 'clay' ? 2200 : input.soilTexture === 'loam' ? 1400 : 800
    const limeDoseKgPerHa = Math.round((phDeficit * caoPerPhUnit) / LIME_CAO_EQUIVALENT[limeProduct])
    if (!sodicityDispersionRisk) {
      recommendedProduct = limeProduct
      recommendedDoseKgPerHa = limeDoseKgPerHa
    }
    advisories.push(`Subsoil aluminum root-toxicity risk (pH ${input.subsoilPh} < 5.0): apply ${limeDoseKgPerHa} kg/ha ${limeProduct} (CaO-equivalent normalized) and deep-loosen compaction pan.`)
  }
  else if (!sodicityDispersionRisk && input.caToMgRatio < 3.0) {
    advisories.push(`Tight Ca:Mg ratio (${input.caToMgRatio}:1 < 3:1): prefer high-calcium lime or gypsum over Mg-rich dolomite on next pass.`)
  }

  return {
    aluminumToxicityRisk,
    sodicityDispersionRisk,
    recommendedProduct,
    recommendedDoseKgPerHa,
    advisories,
  }
}
