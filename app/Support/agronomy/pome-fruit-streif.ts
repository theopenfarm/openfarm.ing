/**
 * Pome-Fruit (Apple/Pear) Streif Ripeness Index, Bitter-Pit (Stippe) &
 * Mills Table Apple Scab (Venturia inaequalis) Guard.
 */

export interface PomeFruitStreifInput {
  orchardBlock: string
  cultivar: string
  firmnessKgCm2: number
  solubleSolidsBrix: number
  starchIndex1To10: number
  fruitPotassiumMg100g: number
  fruitMagnesiumMg100g: number
  fruitCalciumMg100g: number
  leafWetnessHours: number
  meanWetTempC: number
}

export interface PomeFruitStreifResult {
  orchardBlock: string
  cultivar: string
  streifIndex: number
  harvestWindow: 'too_early' | 'optimal_ca_storage' | 'immediate_fresh_market' | 'overripe'
  kMgToCaRatio: number
  bitterPitRisk: 'low' | 'moderate' | 'high'
  millsScabRisk: 'none' | 'light' | 'moderate' | 'severe'
  recommendations: string[]
}

function evaluateMillsScab(hours: number, tempC: number): 'none' | 'light' | 'moderate' | 'severe' {
  if (hours <= 0 || tempC < 2 || tempC > 26) return 'none'
  // Simplified Mills / MacHardy threshold curve (optimal 16-24 C needs ~9h light, ~12h moderate, ~18h severe)
  const factor = tempC >= 16 && tempC <= 24 ? 1.0 : tempC >= 10 ? 1.4 : 2.1
  if (hours >= 18 * factor) return 'severe'
  if (hours >= 12 * factor) return 'moderate'
  if (hours >= 9 * factor) return 'light'
  return 'none'
}

export function evaluatePomeFruitStreif(input: PomeFruitStreifInput): PomeFruitStreifResult {
  const denom = Math.max(0.01, input.solubleSolidsBrix * input.starchIndex1To10)
  const streifIndex = Number((input.firmnessKgCm2 / denom).toFixed(3))

  let harvestWindow: PomeFruitStreifResult['harvestWindow'] = 'optimal_ca_storage'
  if (streifIndex > 0.14) harvestWindow = 'too_early'
  else if (streifIndex >= 0.08) harvestWindow = 'optimal_ca_storage'
  else if (streifIndex >= 0.05) harvestWindow = 'immediate_fresh_market'
  else harvestWindow = 'overripe'

  const ca = Math.max(0.1, input.fruitCalciumMg100g)
  const kMgToCaRatio = Number(((input.fruitPotassiumMg100g + input.fruitMagnesiumMg100g) / ca).toFixed(1))

  let bitterPitRisk: PomeFruitStreifResult['bitterPitRisk'] = 'low'
  if (kMgToCaRatio >= 30 || input.fruitCalciumMg100g < 4.5) bitterPitRisk = 'high'
  else if (kMgToCaRatio >= 24 || input.fruitCalciumMg100g < 5.5) bitterPitRisk = 'moderate'

  const millsScabRisk = evaluateMillsScab(input.leafWetnessHours, input.meanWetTempC)
  const recommendations: string[] = []

  if (harvestWindow === 'optimal_ca_storage') {
    recommendations.push(`Streif Index ${streifIndex} is inside the 0.08-0.14 window for long-term ULO/CA cold storage.`)
  }
  else if (harvestWindow === 'too_early') {
    recommendations.push(`Streif Index ${streifIndex} exceeds 0.14; delay picking 4-6 days and re-sample starch iodine index.`)
  }
  else if (harvestWindow === 'immediate_fresh_market') {
    recommendations.push(`Streif Index ${streifIndex} is below 0.08; route lot to short-term cold room or direct fresh sales.`)
  }
  else {
    recommendations.push(`Streif Index ${streifIndex} indicates overripe fruit; divert to processing/cider to prevent storage breakdown.`)
  }

  if (bitterPitRisk !== 'low') {
    recommendations.push(`Bitter-pit (Stippe) risk ${bitterPitRisk} ((K+Mg)/Ca=${kMgToCaRatio}, Ca=${input.fruitCalciumMg100g} mg/100g); apply foliar CaCl2 or prioritize early marketing.`)
  }

  if (millsScabRisk !== 'none') {
    recommendations.push(`Mills apple scab (Venturia inaequalis) infection risk is ${millsScabRisk} (${input.leafWetnessHours} h wet at ${input.meanWetTempC} C); evaluate curative fungicide window within 36 h.`)
  }

  return {
    orchardBlock: input.orchardBlock,
    cultivar: input.cultivar,
    streifIndex,
    harvestWindow,
    kMgToCaRatio,
    bitterPitRisk,
    millsScabRisk,
    recommendations,
  }
}
