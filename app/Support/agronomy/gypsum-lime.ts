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
  recommendedProduct: 'none' | 'agricultural_gypsum_caso4' | 'dolomitic_lime_camg' | 'burnt_lime_cao'
  recommendedDoseKgPerHa: number
  advisories: string[]
}

export function evaluateGypsumLime(input: GypsumLimeInput): GypsumLimeEvaluation {
  const advisories: string[] = []
  const aluminumToxicityRisk = input.subsoilPh < 5.0
  const sodicityDispersionRisk = input.exchangeableSodiumPct > 6.0

  let recommendedProduct: GypsumLimeEvaluation['recommendedProduct'] = 'none'
  let recommendedDoseKgPerHa = 0

  if (sodicityDispersionRisk) {
    recommendedProduct = 'agricultural_gypsum_caso4'
    // Gypsum requirement scales with excess ESP above 4% and soil CEC
    const excessEsp = Math.max(1, input.exchangeableSodiumPct - 4)
    recommendedDoseKgPerHa = Math.round(excessEsp * Math.max(5, input.cecMeqPer100g) * 32)
    advisories.push(`Sodic soil crusting/dispersion risk (ESP ${input.exchangeableSodiumPct}% > 6%): apply ${recommendedDoseKgPerHa} kg/ha CaSO4 gypsum to flocculate clay without raising pH.`)
  }
  else if (aluminumToxicityRisk) {
    recommendedProduct = input.caToMgRatio > 9 ? 'dolomitic_lime_camg' : (input.soilTexture === 'clay' ? 'burnt_lime_cao' : 'dolomitic_lime_camg')
    const phDeficit = Math.max(0.2, 5.8 - input.subsoilPh)
    const textureFactor = input.soilTexture === 'clay' ? 2800 : input.soilTexture === 'loam' ? 2100 : 1300
    recommendedDoseKgPerHa = Math.round(phDeficit * textureFactor)
    advisories.push(`Subsoil aluminum root-toxicity risk (pH ${input.subsoilPh} < 5.0): apply ${recommendedDoseKgPerHa} kg/ha ${recommendedProduct} and deep-loosen compaction pan.`)
  }
  else if (input.caToMgRatio < 3.0) {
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
