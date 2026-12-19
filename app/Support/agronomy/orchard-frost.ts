/**
 * Orchard & Vineyard Winter Chill Hours (< 7.2 C) + Spring Late-Frost Protection Sizer.
 *
 * Evaluates winter dormancy chill fulfillment and sizes spring frost countermeasures:
 * overhead frost-sprinkler rate (mm/h & m^3/ha), paraffin frost candles/ha, or
 * autonomous drone inversion mixing when a warm inversion layer sits overhead.
 */

export type PerennialCrop = 'apple' | 'cherry' | 'vineyard' | 'pear'

export interface OrchardFrostInput {
  crop: PerennialCrop
  hectares: number
  accumulatedChillHoursBelow7C: number
  bloomStage: 'dormant' | 'green_tip' | 'full_bloom' | 'fruitlet'
  forecastMinTempC: number
  inversionTempAt15mC: number
  frostDurationHours: number
  overheadSprinklerAvailable?: boolean
}

export interface OrchardFrostPlan {
  crop: PerennialCrop
  chillTargetHours: number
  chillFulfilledPct: number
  criticalDamageTempC: number
  frostRisk: 'none' | 'watch' | 'critical_protect_now'
  recommendedMethod: 'none' | 'drone_inversion_mixing' | 'overhead_frost_sprinklers' | 'frost_candles_and_wind'
  sprinklerWaterRateMmHr: number
  totalWaterRequiredM3: number
  frostCandlesRequired: number
  advisory: string
}

const CHILL_TARGETS: Record<PerennialCrop, number> = {
  apple: 900,
  cherry: 800,
  pear: 750,
  vineyard: 400,
}

const CRITICAL_TEMP: Record<OrchardFrostInput['bloomStage'], number> = {
  dormant: -12,
  green_tip: -4.0,
  full_bloom: -1.5,
  fruitlet: -1.0,
}

export function evaluateOrchardFrostPlan(input: OrchardFrostInput): OrchardFrostPlan {
  const validCrop = Object.prototype.hasOwnProperty.call(CHILL_TARGETS, input.crop)
  const validStage = Object.prototype.hasOwnProperty.call(CRITICAL_TEMP, input.bloomStage)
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

  if (!validCrop || !validStage || !numericsOk) {
    return {
      crop: validCrop ? input.crop : 'apple',
      chillTargetHours: validCrop ? CHILL_TARGETS[input.crop] : 900,
      chillFulfilledPct: 0,
      criticalDamageTempC: validStage ? CRITICAL_TEMP[input.bloomStage] : -1.5,
      frostRisk: 'critical_protect_now',
      recommendedMethod: input.overheadSprinklerAvailable ? 'overhead_frost_sprinklers' : 'frost_candles_and_wind',
      sprinklerWaterRateMmHr: input.overheadSprinklerAvailable ? 4.0 : 0,
      totalWaterRequiredM3: 0,
      frostCandlesRequired: 0,
      advisory: 'Invalid crop, bloomStage, or non-finite/non-positive orchard frost parameters: verify frost sensors immediately.',
    }
  }
  const ha = Number(input.hectares)
  const chillTarget = CHILL_TARGETS[input.crop]
  const chillFulfilledPct = Number(Math.min(100, (input.accumulatedChillHoursBelow7C / chillTarget) * 100).toFixed(1))
  const critTemp = CRITICAL_TEMP[input.bloomStage]
  const inversionDelta = Number((input.inversionTempAt15mC - input.forecastMinTempC).toFixed(1))
  const durationH = Math.min(24, Number(input.frostDurationHours))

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
      advisory = `Strong +${inversionDelta} C warm inversion layer at 15 m (${input.inversionTempAt15mC} C aloft, estimated mixed canopy ${mixedCanopyTempC.toFixed(1)} C): launch autonomous drone thermal-mixing sorties.`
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
  const totalWaterRequiredM3 = Number((sprinklerRate * durationH * ha * 10).toFixed(1))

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
