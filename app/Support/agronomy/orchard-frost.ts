/**
 * Orchard & Vineyard Winter Chill Hours (< 7.2 C) + Spring Late-Frost Protection Sizer.
 *
 * Evaluates winter dormancy chill fulfillment and sizes spring frost countermeasures:
 * overhead frost-sprinkler rate (mm/h & m^3/ha), paraffin frost candles/ha, or
 * autonomous drone inversion mixing when a warm inversion layer sits overhead.
 */

export const PERENNIAL_CROPS = ['apple', 'cherry', 'vineyard', 'pear'] as const
export type PerennialCrop = typeof PERENNIAL_CROPS[number]
export const BLOOM_STAGES = ['dormant', 'green_tip', 'full_bloom', 'fruitlet'] as const

export interface OrchardFrostInput {
  crop: PerennialCrop
  hectares: number
  accumulatedChillHoursBelow7C: number
  bloomStage: typeof BLOOM_STAGES[number]
  forecastMinTempC: number
  inversionTempAt15mC: number
  frostDurationHours: number
  overheadSprinklerAvailable?: boolean
}

export interface OrchardFrostPlan {
  crop: PerennialCrop
  chillTargetHours: number | null
  chillFulfilledPct: number | null
  criticalDamageTempC: number | null
  frostRisk: 'not_assessed' | 'none' | 'watch' | 'critical_protect_now'
  recommendedMethod: 'not_assessed' | 'none' | 'drone_inversion_mixing' | 'overhead_frost_sprinklers' | 'frost_candles_and_wind'
  sprinklerWaterRateMmHr: number | null
  totalWaterRequiredM3: number | null
  frostCandlesRequired: number | null
  advisory: string
}

const CHILL_TARGETS: Record<PerennialCrop, number> = {
  apple: 900,
  cherry: 800,
  pear: 750,
  vineyard: 400,
}

type CriticalTemps = Record<typeof BLOOM_STAGES[number], number>
const TREE_FRUIT: CriticalTemps = { dormant: -12, green_tip: -4.0, full_bloom: -1.5, fruitlet: -1.0 }

/**
 * Air temperature at which damage starts. Tree fruit in full bloom loses its first tenth
 * at about -2.2 C and held -1.7 C as the older standard (MSU and WSU tables); green vine
 * tissue is hurt from -1 C on. Each figure stays on the safe side of those.
 */
export const CRITICAL_FROST_TEMP_C: Record<PerennialCrop, CriticalTemps> = {
  apple: TREE_FRUIT,
  cherry: TREE_FRUIT,
  pear: TREE_FRUIT,
  vineyard: { dormant: -12, green_tip: -1.0, full_bloom: -1.0, fruitlet: -1.0 },
}

/** For blossom of a crop nobody named: the most sensitive one in the table. */
export const DEFAULT_BLOSSOM_DAMAGE_C = Math.max(...PERENNIAL_CROPS.map(crop => CRITICAL_FROST_TEMP_C[crop].full_bloom))

export function evaluateOrchardFrostPlan(input: OrchardFrostInput): OrchardFrostPlan {
  const numericsOk = [
    input.hectares,
    input.accumulatedChillHoursBelow7C,
    input.forecastMinTempC,
    input.inversionTempAt15mC,
    input.frostDurationHours,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.hectares > 0
    && input.accumulatedChillHoursBelow7C >= 0
    && input.frostDurationHours > 0

  if (!PERENNIAL_CROPS.includes(input.crop) || !BLOOM_STAGES.includes(input.bloomStage) || !numericsOk) {
    return {
      crop: input.crop,
      chillTargetHours: null,
      chillFulfilledPct: null,
      criticalDamageTempC: null,
      frostRisk: 'not_assessed',
      recommendedMethod: 'not_assessed',
      sprinklerWaterRateMmHr: null,
      totalWaterRequiredM3: null,
      frostCandlesRequired: null,
      advisory: 'Frost risk not assessed: the crop, the bloom stage or a frost reading is missing or cannot be read. Check the frost sensors before the night.',
    }
  }
  const ha = input.hectares
  const chillTarget = CHILL_TARGETS[input.crop]
  const chillFulfilledPct = Number(Math.min(100, (input.accumulatedChillHoursBelow7C / chillTarget) * 100).toFixed(1))
  const critTemp = CRITICAL_FROST_TEMP_C[input.crop][input.bloomStage]
  const inversionDelta = input.inversionTempAt15mC - input.forecastMinTempC

  let frostRisk: OrchardFrostPlan['frostRisk'] = 'none'
  if (input.forecastMinTempC <= critTemp)
    frostRisk = 'critical_protect_now'
  else if (input.forecastMinTempC <= critTemp + 2.0)
    frostRisk = 'watch'

  let recommendedMethod: OrchardFrostPlan['recommendedMethod'] = 'none'
  let sprinklerRate = 0
  let candles = 0
  let advisory = `Forecast min ${input.forecastMinTempC} C stays safely above ${input.bloomStage} threshold (${critTemp} C).`

  // Rotor downwash mixes ~45% of the 15 m inversion delta into the canopy; standalone mixing is only
  // safe when the 15 m layer is genuinely above critical damage temp AND mixed canopy temp stays safe.
  const mixedCanopyTempC = input.forecastMinTempC + 0.45 * inversionDelta
  const droneMixingSafe = inversionDelta >= 2.5
    && input.forecastMinTempC >= -3.5
    && input.inversionTempAt15mC > critTemp + 1.0
    && mixedCanopyTempC > critTemp + 0.5

  if (frostRisk !== 'none') {
    if (droneMixingSafe) {
      recommendedMethod = 'drone_inversion_mixing'
      advisory = `Strong +${inversionDelta.toFixed(1)} C warm inversion layer at 15 m (${input.inversionTempAt15mC} C aloft, estimated mixed canopy ${mixedCanopyTempC.toFixed(1)} C): launch autonomous drone thermal-mixing sorties.`
    }
    else if (input.overheadSprinklerAvailable) {
      recommendedMethod = 'overhead_frost_sprinklers'
      sprinklerRate = input.forecastMinTempC <= -4 ? 4.0 : 3.0
      advisory = `Run overhead frost irrigation at ${sprinklerRate} mm/h continuously until wet-bulb temp rises above 0 C.`
    }
    else {
      recommendedMethod = 'frost_candles_and_wind'
      const candlesPerHa = input.forecastMinTempC <= -4 ? 350 : 220
      candles = Math.ceil(ha * candlesPerHa)
      advisory = `Inversion mixing insufficient (${input.inversionTempAt15mC} C at 15 m vs ${critTemp} C threshold) and no overhead sprinklers: stage ${candles} paraffin frost candles (${candlesPerHa}/ha) before 02:00.`
    }
  }

  // 1 mm over 1 ha = 10 m^3
  const totalWaterRequiredM3 = Number((sprinklerRate * input.frostDurationHours * ha * 10).toFixed(1))

  return {
    crop: input.crop,
    chillTargetHours: chillTarget,
    chillFulfilledPct,
    criticalDamageTempC: critTemp,
    frostRisk,
    recommendedMethod,
    sprinklerWaterRateMmHr: sprinklerRate,
    totalWaterRequiredM3,
    frostCandlesRequired: candles,
    advisory,
  }
}
