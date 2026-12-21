/**
 * Asparagus (Spargel) Ridge Soil-Temperature, Double-Foil Flip Trigger &
 * German Johanni (June 24) Crown-Reserve Harvest Cutoff Guard.
 */

export interface AsparagusRidgeInput {
  parcelName: string
  ridgeCoreTempC: number
  currentFoilSide: 'black_warming' | 'white_cooling' | 'none'
  leafWetnessHours: number
  airTempC: number
  harvestMonth: number // 1-12
  harvestDay: number // 1-31
  standAgeYears: number
}

export interface AsparagusRidgeResult {
  parcelName: string
  recommendedFoilAction: 'keep_black' | 'keep_white' | 'flip_to_white' | 'flip_to_black' | 'remove_foil_post_harvest'
  harvestStatus: 'active_optimal' | 'slow_cool_soil' | 'cut_twice_daily_heat' | 'stop_harvest_johanni'
  stemphyliumRisk: 'low' | 'moderate' | 'high'
  recommendations: string[]
}

export function evaluateAsparagusRidge(input: AsparagusRidgeInput): AsparagusRidgeResult {
  const recommendations: string[] = []
  const invalid = !Number.isFinite(input.ridgeCoreTempC)
    || !Number.isFinite(input.leafWetnessHours) || input.leafWetnessHours < 0
    || !Number.isFinite(input.airTempC)
    || !Number.isFinite(input.harvestMonth) || input.harvestMonth < 1 || input.harvestMonth > 12
    || !Number.isFinite(input.harvestDay) || input.harvestDay < 1 || input.harvestDay > 31
    || !Number.isFinite(input.standAgeYears) || input.standAgeYears < 1

  if (invalid) {
    return {
      parcelName: input.parcelName,
      recommendedFoilAction: 'remove_foil_post_harvest',
      harvestStatus: 'stop_harvest_johanni',
      stemphyliumRisk: 'high',
      recommendations: ['Invalid asparagus ridge telemetry or calendar date; verify soil probe and harvest date.'],
    }
  }

  // German Johanni rule: harvest runs March-June (cutoff June 24, or June 10 for <= 3-yr stands)
  const cutoffDay = input.standAgeYears <= 3 ? 10 : 24
  const offSeason = input.harvestMonth < 3 || input.harvestMonth > 6
  const pastJohanni = offSeason || (input.harvestMonth === 6 && input.harvestDay > cutoffDay)

  let harvestStatus: AsparagusRidgeResult['harvestStatus'] = 'active_optimal'
  let recommendedFoilAction: AsparagusRidgeResult['recommendedFoilAction'] = 'keep_black'

  if (pastJohanni) {
    harvestStatus = 'stop_harvest_johanni'
    recommendedFoilAction = 'remove_foil_post_harvest'
    recommendations.push(
      offSeason
        ? `Month ${input.harvestMonth} is outside the spring asparagus harvest window (Mar-Jun); keep ridges un-foiled for crown dormancy/fern growth.`
        : `Harvest cutoff reached (Johanni rule: June ${cutoffDay} for ${input.standAgeYears}-year stand); halt cutting and remove thermal foil to build fern carbohydrate reserves.`,
    )
  }
  else if (input.ridgeCoreTempC > 24.0) {
    harvestStatus = 'cut_twice_daily_heat'
    recommendedFoilAction = input.currentFoilSide === 'white_cooling' ? 'keep_white' : 'flip_to_white'
    recommendations.push(`Ridge temperature ${input.ridgeCoreTempC} C exceeds 24 C; use white cooling foil side and harvest twice daily to prevent open tips and hollow spears.`)
  }
  else if (input.ridgeCoreTempC < 16.0) {
    harvestStatus = 'slow_cool_soil'
    recommendedFoilAction = input.currentFoilSide === 'black_warming' ? 'keep_black' : 'flip_to_black'
    recommendations.push(`Ridge temperature ${input.ridgeCoreTempC} C is below 16 C growth threshold; use black warming foil side to accelerate spear emergence.`)
  }
  else {
    harvestStatus = 'active_optimal'
    if (input.ridgeCoreTempC >= 21.5) {
      recommendedFoilAction = input.currentFoilSide === 'white_cooling' ? 'keep_white' : 'flip_to_white'
    }
    else {
      recommendedFoilAction = input.currentFoilSide === 'black_warming' ? 'keep_black' : 'flip_to_black'
    }
    // 16-24 C is harvestable; only 18-22 C is called ideal, and the foil advice says which way it is drifting.
    recommendations.push(input.ridgeCoreTempC < 18
      ? `Ridge core ${input.ridgeCoreTempC} C is harvestable but below the ideal 18-22 C; keep the black warming side up.`
      : input.ridgeCoreTempC > 22
        ? `Ridge core ${input.ridgeCoreTempC} C is harvestable but above the ideal 18-22 C; turn the white cooling side up.`
        : input.ridgeCoreTempC >= 21.5
          ? `Ridge core ${input.ridgeCoreTempC} C is inside the ideal 18-22 C white-spear harvest window, near its top; turn the white cooling side up.`
          : `Ridge core ${input.ridgeCoreTempC} C is inside the ideal 18-22 C white-spear harvest window.`)
  }

  let stemphyliumRisk: AsparagusRidgeResult['stemphyliumRisk'] = 'low'
  if (input.leafWetnessHours >= 12 && input.airTempC >= 16 && input.airTempC <= 26) {
    stemphyliumRisk = 'high'
    recommendations.push(`High Stemphylium vesicarium pressure (${input.leafWetnessHours} h wetness at ${input.airTempC} C); inspect fern canopy and plan fungicide rotation.`)
  }
  else if (input.leafWetnessHours >= 8 && input.airTempC >= 14) {
    stemphyliumRisk = 'moderate'
  }

  return {
    parcelName: input.parcelName,
    recommendedFoilAction,
    harvestStatus,
    stemphyliumRisk,
    recommendations,
  }
}
