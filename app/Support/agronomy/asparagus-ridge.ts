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
  recommendedFoilAction: 'keep_black' | 'flip_to_white' | 'flip_to_black' | 'remove_foil_post_harvest'
  harvestStatus: 'active_optimal' | 'slow_cool_soil' | 'cut_twice_daily_heat' | 'stop_harvest_johanni'
  stemphyliumRisk: 'low' | 'moderate' | 'high'
  recommendations: string[]
}

export function evaluateAsparagusRidge(input: AsparagusRidgeInput): AsparagusRidgeResult {
  const recommendations: string[] = []
  // German Johanni rule: terminate harvest by June 24 (month 6, day 24) or June 10 for young 3-year stands
  const cutoffDay = input.standAgeYears <= 3 ? 10 : 24
  const pastJohanni = input.harvestMonth > 6 || (input.harvestMonth === 6 && input.harvestDay > cutoffDay)

  let harvestStatus: AsparagusRidgeResult['harvestStatus'] = 'active_optimal'
  let recommendedFoilAction: AsparagusRidgeResult['recommendedFoilAction'] = 'keep_black'

  if (pastJohanni) {
    harvestStatus = 'stop_harvest_johanni'
    recommendedFoilAction = 'remove_foil_post_harvest'
    recommendations.push(`Harvest cutoff reached (Johanni rule: June ${cutoffDay} for ${input.standAgeYears}-year stand); halt cutting and remove thermal foil to build fern carbohydrate reserves.`)
  }
  else if (input.ridgeCoreTempC > 24.0) {
    harvestStatus = 'cut_twice_daily_heat'
    recommendedFoilAction = 'flip_to_white'
    recommendations.push(`Ridge temperature ${input.ridgeCoreTempC} C exceeds 24 C; flip thermal foil to white cooling side and harvest twice daily to prevent open tips and hollow spears.`)
  }
  else if (input.ridgeCoreTempC < 16.0) {
    harvestStatus = 'slow_cool_soil'
    recommendedFoilAction = input.currentFoilSide === 'black_warming' ? 'keep_black' : 'flip_to_black'
    recommendations.push(`Ridge temperature ${input.ridgeCoreTempC} C is below 16 C growth threshold; use black warming foil side to accelerate spear emergence.`)
  }
  else {
    harvestStatus = 'active_optimal'
    recommendedFoilAction = input.ridgeCoreTempC >= 21.5 ? 'flip_to_white' : 'keep_black'
    recommendations.push(`Ridge core ${input.ridgeCoreTempC} C is inside the ideal 18-22 C white-spear harvest window.`)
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
