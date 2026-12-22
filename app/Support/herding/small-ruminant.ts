/**
 * Sheep & Goat Small-Ruminant Welfare, Lambing Hypothermia, FAMACHA (1-5)
 * Targeted Worming & Pre-Summer Shearing Guard.
 */

import { isBelow, roundDown } from '../limits'

export interface SmallRuminantInput {
  species: 'sheep' | 'goat'
  eweOrDoeCount: number
  lambingPenAreaM2: number
  newbornAirTempC: number
  newbornWindMs: number
  highestFamachaScore: 1 | 2 | 3 | 4 | 5
  wetPastureDays14d: number
  fleeceLengthCm?: number
  forecastMaxTempC: number
}

export interface SmallRuminantEvaluation {
  compliant: boolean
  areaPerMotherM2: number
  lambHypothermiaRisk: 'low' | 'moderate' | 'critical'
  targetedDewormingRequired: boolean
  footrotRisk: 'low' | 'moderate' | 'high'
  /** `null` for sheep facing heat whose fleece was not measured. */
  shearingDueBeforeHeat: boolean | null
  advisories: string[]
}

export function evaluateSmallRuminant(input: SmallRuminantInput): SmallRuminantEvaluation {
  const advisories: string[] = []
  const validSpecies = input.species === 'sheep' || input.species === 'goat'
  const numericsOk = [
    input.eweOrDoeCount,
    input.lambingPenAreaM2,
    input.newbornAirTempC,
    input.newbornWindMs,
    input.highestFamachaScore,
    input.wetPastureDays14d,
    input.forecastMaxTempC,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.eweOrDoeCount > 0
    && input.lambingPenAreaM2 > 0
    && input.newbornWindMs >= 0
    && Number.isInteger(input.highestFamachaScore) && input.highestFamachaScore >= 1 && input.highestFamachaScore <= 5
    && input.wetPastureDays14d >= 0 && input.wetPastureDays14d <= 14
    && (input.fleeceLengthCm === undefined || (typeof input.fleeceLengthCm === 'number' && Number.isFinite(input.fleeceLengthCm) && input.fleeceLengthCm >= 0))

  if (!validSpecies || !numericsOk) {
    return {
      compliant: false,
      areaPerMotherM2: 0,
      lambHypothermiaRisk: 'critical',
      targetedDewormingRequired: false,
      footrotRisk: 'high',
      shearingDueBeforeHeat: null,
      advisories: ['Fail-closed small-ruminant welfare alert: unknown species or out-of-range lambing/FAMACHA/wind/fleece telemetry.'],
    }
  }
  const mothers = Math.max(1, Math.floor(input.eweOrDoeCount))
  const rawAreaPerMotherM2 = input.lambingPenAreaM2 / mothers
  const areaPerMotherM2 = roundDown(rawAreaPerMotherM2, 2)
  const minArea = input.species === 'goat' ? 2.0 : 1.5
  let compliant = true

  if (isBelow(rawAreaPerMotherM2, minArea)) {
    compliant = false
    advisories.push(`Lambing/kidding pen space (${areaPerMotherM2} m^2/animal) below ${minArea} m^2 welfare floor.`)
  }

  // Newborn wet lambs/kids suffer rapid hypothermia below 5 C with wind
  let lambHypothermiaRisk: SmallRuminantEvaluation['lambHypothermiaRisk'] = 'low'
  if (input.newbornAirTempC <= 2 || (input.newbornAirTempC <= 6 && input.newbornWindMs >= 5)) {
    lambHypothermiaRisk = 'critical'
    advisories.push('Critical newborn lamb/kid hypothermia hazard: move births into dry draught-free pens with heat lamps and check colostrum intake.')
  }
  else if (input.newbornAirTempC <= 8 && input.newbornWindMs >= 3) {
    lambHypothermiaRisk = 'moderate'
  }

  // FAMACHA score 4 or 5 indicates severe Haemonchus contortus anemia -> targeted selective treatment
  const targetedDewormingRequired = input.highestFamachaScore >= 4
  if (targetedDewormingRequired) {
    advisories.push(`FAMACHA score ${input.highestFamachaScore}/5: administer targeted selective anthelmintic only to affected animals (preserve refugia).`)
  }

  let footrotRisk: SmallRuminantEvaluation['footrotRisk'] = 'low'
  if (input.wetPastureDays14d >= 10) {
    footrotRisk = 'high'
    advisories.push('High interdigital footrot (Moderhinke) risk from prolonged wet pasture: run zinc-sulfate footbath and trim hooves.')
  }
  else if (input.wetPastureDays14d >= 6) {
    footrotRisk = 'moderate'
  }

  const heatAhead = input.species === 'sheep' && input.forecastMaxTempC >= 24
  const shearingDueBeforeHeat = !heatAhead ? false : input.fleeceLengthCm === undefined ? null : input.fleeceLengthCm >= 6
  if (shearingDueBeforeHeat === null) {
    advisories.push('Fleece length not measured ahead of a >= 24 C forecast: check whether the flock is due for shearing.')
  }
  if (shearingDueBeforeHeat) {
    advisories.push('Unshorn fleece (>= 6 cm) ahead of >= 24 C forecast: schedule pre-summer shearing to prevent heat stress and flystrike.')
  }

  return {
    compliant,
    areaPerMotherM2,
    lambHypothermiaRisk,
    targetedDewormingRequired,
    footrotRisk,
    shearingDueBeforeHeat,
    advisories,
  }
}
