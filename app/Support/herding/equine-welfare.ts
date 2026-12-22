/**
 * Equine Boarding Welfare (German BMEL Guidelines), Pasture Fructan Laminitis (Hufrehe)
 * & Selective Deworming (FEC) Guard.
 */

import { isBelow, roundUp } from '../limits'

export interface EquineWelfareInput {
  withersHeightCm: number
  boxFloorAreaM2: number
  dailyTurnoutHours: number
  overnightMinTempC: number
  morningSunny: boolean
  ragwortDetectedInPaddock: boolean
  fecalEggCountEpg: number
  metabolicLaminitisProne: boolean
}

export interface EquineWelfareEvaluation {
  bmelStallCompliant: boolean
  minRequiredBoxM2: number
  fructanLaminitisRisk: 'low' | 'moderate' | 'high'
  paddockSafeForGrazing: boolean
  dewormingIndicated: boolean
  violations: string[]
  advisories: string[]
}

export function evaluateEquineWelfare(input: EquineWelfareInput): EquineWelfareEvaluation {
  const violations: string[] = []
  const advisories: string[] = []
  const numericsOk = [
    input.withersHeightCm,
    input.boxFloorAreaM2,
    input.dailyTurnoutHours,
    input.overnightMinTempC,
    input.fecalEggCountEpg,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.withersHeightCm > 0
    && input.boxFloorAreaM2 >= 0
    && input.dailyTurnoutHours >= 0
    && input.fecalEggCountEpg >= 0
    && [input.morningSunny, input.ragwortDetectedInPaddock, input.metabolicLaminitisProne].every(v => typeof v === 'boolean')

  if (!numericsOk) {
    return {
      bmelStallCompliant: false,
      minRequiredBoxM2: 12,
      fructanLaminitisRisk: 'high',
      paddockSafeForGrazing: false,
      dewormingIndicated: false,
      violations: ['Fail-closed BMEL equine welfare block: missing, non-finite or negative stall, turnout, temperature, pasture, or FEC parameters.'],
      advisories: [],
    }
  }

  // German BMEL Leitlinien Pferdehaltung: box area >= (2 * withers_m)^2 and daily free-movement turnout >= 2h
  const requiredBoxM2 = (2 * input.withersHeightCm / 100) ** 2
  const minRequiredBoxM2 = roundUp(requiredBoxM2, 2)
  const boxAreaOk = !isBelow(input.boxFloorAreaM2, requiredBoxM2)
  const turnoutOk = input.dailyTurnoutHours >= 2
  const bmelStallCompliant = boxAreaOk && turnoutOk
  if (!boxAreaOk) {
    violations.push(`Stall floor area (${input.boxFloorAreaM2} m^2) below BMEL minimum (${minRequiredBoxM2} m^2 for ${input.withersHeightCm} cm withers).`)
  }
  if (!turnoutOk) {
    violations.push(`Daily free-movement turnout (${input.dailyTurnoutHours} h) below BMEL welfare recommendation.`)
  }

  // Cool nights (<= 5 C) + bright sunny morning spike grass fructan accumulation -> Hufrehe / laminitis risk
  let fructanLaminitisRisk: EquineWelfareEvaluation['fructanLaminitisRisk'] = 'low'
  if (input.overnightMinTempC <= 4 && input.morningSunny) {
    fructanLaminitisRisk = 'high'
    advisories.push('High grass fructan spike (cold night + bright sun): delay grazing turnout for metabolic/EMS horses or use dry hay.')
  }
  else if (input.overnightMinTempC <= 8 && input.morningSunny) {
    fructanLaminitisRisk = 'moderate'
  }

  if (input.ragwortDetectedInPaddock) {
    violations.push('Toxic ragwort (Jakobskreuzkraut / Jacobaea vulgaris) detected: lock out paddock immediately and remove before haymaking.')
  }

  const paddockSafeForGrazing = !input.ragwortDetectedInPaddock && !(input.metabolicLaminitisProne && fructanLaminitisRisk === 'high')

  // Selective deworming threshold: >= 200 strongyle eggs per gram (EPG)
  const dewormingIndicated = input.fecalEggCountEpg >= 200
  if (dewormingIndicated) {
    advisories.push(`FEC (${input.fecalEggCountEpg} EPG >= 200 EPG): targeted anthelmintic treatment indicated with 14-day efficacy re-test.`)
  }

  return {
    bmelStallCompliant,
    minRequiredBoxM2,
    fructanLaminitisRisk,
    paddockSafeForGrazing,
    dewormingIndicated,
    violations,
    advisories,
  }
}
