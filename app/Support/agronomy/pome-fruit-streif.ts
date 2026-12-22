/**
 * Pome-Fruit (Apple/Pear) Streif Ripeness Index, Bitter-Pit (Stippe) &
 * Revised Mills / MacHardy Apple Scab (Venturia inaequalis) Table Guard.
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

// Revised Mills table (MacHardy and Gadoury 1989, with Stensvand et al. 1997 below 6 C, as the
// extension services publish it): hours of leaf wetness for a light ascospore infection by the mean
// temperature while wet, in C. It replaced Mills' 1944 table, which overstated the hours needed by
// about three, so the old values missed infections.
const MILLS_LIGHT_HOURS: Array<[number, number]> = [
  [1, 41],
  [2, 35],
  [3, 30],
  [4, 28],
  [5, 21],
  [6, 18],
  [7, 15],
  [8, 13],
  [9, 12],
  [10, 11],
  [11, 9],
  [12, 8],
  [13, 8],
  [14, 7],
  [15, 7],
  [16, 6],
  [24, 6],
  [25, 8],
  [26, 11],
]
const MILLS_MIN_C = MILLS_LIGHT_HOURS[0]![0]
const MILLS_MAX_C = MILLS_LIGHT_HOURS.at(-1)![0]

/** Light-infection hours at `tempC`, interpolated between whole degrees; `tempC` must be inside the table. */
function interpolateLightHours(tempC: number): number {
  for (let i = 0; i < MILLS_LIGHT_HOURS.length - 1; i++) {
    const [t0, h0] = MILLS_LIGHT_HOURS[i]!
    const [t1, h1] = MILLS_LIGHT_HOURS[i + 1]!
    if (tempC >= t0 && tempC <= t1) {
      const frac = (tempC - t0) / (t1 - t0)
      return h0 + frac * (h1 - h0)
    }
  }
  throw new RangeError(`No Mills value for ${tempC} C`)
}

// The revised table gives the light-infection hours only; moderate and severe keep Mills'
// original ratios to them (about 4/3 and 2).
function evaluateMillsScab(hours: number, tempC: number): 'none' | 'light' | 'moderate' | 'severe' {
  if (!Number.isFinite(hours) || !Number.isFinite(tempC) || hours <= 0 || tempC < MILLS_MIN_C || tempC > MILLS_MAX_C) return 'none'
  const light = interpolateLightHours(tempC)
  if (hours >= light * 2.0) return 'severe'
  if (hours >= light * 1.35) return 'moderate'
  if (hours >= light) return 'light'
  return 'none'
}

export function evaluatePomeFruitStreif(input: PomeFruitStreifInput): PomeFruitStreifResult {
  const invalid = !Number.isFinite(input.firmnessKgCm2) || input.firmnessKgCm2 <= 0
    || !Number.isFinite(input.solubleSolidsBrix) || input.solubleSolidsBrix <= 0
    || !Number.isFinite(input.starchIndex1To10) || input.starchIndex1To10 <= 0
    || !Number.isFinite(input.fruitPotassiumMg100g) || input.fruitPotassiumMg100g < 0
    || !Number.isFinite(input.fruitMagnesiumMg100g) || input.fruitMagnesiumMg100g < 0
    || !Number.isFinite(input.fruitCalciumMg100g) || input.fruitCalciumMg100g <= 0
    || !Number.isFinite(input.leafWetnessHours) || input.leafWetnessHours < 0
    || !Number.isFinite(input.meanWetTempC)

  if (invalid) {
    return {
      orchardBlock: input.orchardBlock,
      cultivar: input.cultivar,
      streifIndex: 0,
      harvestWindow: 'overripe',
      kMgToCaRatio: 0,
      bitterPitRisk: 'high',
      millsScabRisk: 'severe',
      recommendations: ['Non-finite or invalid orchard lab/leaf-wetness telemetry; hold harvest and verify probes.'],
    }
  }

  const denom = Math.max(0.01, input.solubleSolidsBrix * input.starchIndex1To10)
  const streif = input.firmnessKgCm2 / denom
  const streifIndex = Number(streif.toFixed(3))

  let harvestWindow: PomeFruitStreifResult['harvestWindow'] = 'optimal_ca_storage'
  if (streif > 0.14) harvestWindow = 'too_early'
  else if (streif >= 0.08) harvestWindow = 'optimal_ca_storage'
  else if (streif >= 0.05) harvestWindow = 'immediate_fresh_market'
  else harvestWindow = 'overripe'

  const ca = Math.max(0.1, input.fruitCalciumMg100g)
  const kMgToCa = (input.fruitPotassiumMg100g + input.fruitMagnesiumMg100g) / ca
  const kMgToCaRatio = Number(kMgToCa.toFixed(1))

  let bitterPitRisk: PomeFruitStreifResult['bitterPitRisk'] = 'low'
  if (kMgToCa >= 30 || input.fruitCalciumMg100g < 4.5) bitterPitRisk = 'high'
  else if (kMgToCa >= 24 || input.fruitCalciumMg100g < 5.5) bitterPitRisk = 'moderate'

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
