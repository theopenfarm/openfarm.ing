/**
 * Calf Colostrum Immunity (Brix >= 22% / IgG), Weaning Readiness
 * & German TierSchNutztV §8 Calf Housing Welfare Guard.
 */

import { isBelow, roundUp } from '../limits'

export interface CalfColostrumInput {
  calfBirthWeightKg: number
  colostrumBrixPct: number
  hoursSinceBirthAtFirstFeed: number
  firstFeedVolumeLiters: number
  calfAgeWeeks: number
  housedIndividually: boolean
  hutchOrPenAreaM2PerCalf: number
  starterGrainIntakeKgPerDay: number
}

export interface CalfColostrumEvaluation {
  estimatedIgGGPerL: number
  passiveTransferStatus: 'optimal' | 'borderline_supplement' | 'failure_risk'
  tierSchNutztVCompliant: boolean
  readyForWeaning: boolean
  violations: string[]
  advisories: string[]
}

export function evaluateCalfColostrum(input: CalfColostrumInput): CalfColostrumEvaluation {
  const violations: string[] = []
  const advisories: string[] = []

  const invalid = !Number.isFinite(input.calfBirthWeightKg) || input.calfBirthWeightKg <= 0
    || !Number.isFinite(input.colostrumBrixPct) || input.colostrumBrixPct < 0
    || !Number.isFinite(input.hoursSinceBirthAtFirstFeed) || input.hoursSinceBirthAtFirstFeed < 0
    || !Number.isFinite(input.firstFeedVolumeLiters) || input.firstFeedVolumeLiters < 0
    || !Number.isFinite(input.calfAgeWeeks) || input.calfAgeWeeks < 0
    || !Number.isFinite(input.hutchOrPenAreaM2PerCalf) || input.hutchOrPenAreaM2PerCalf < 0
    || !Number.isFinite(input.starterGrainIntakeKgPerDay) || input.starterGrainIntakeKgPerDay < 0
    || typeof input.housedIndividually !== 'boolean'

  if (invalid) {
    return {
      estimatedIgGGPerL: 0,
      passiveTransferStatus: 'failure_risk',
      tierSchNutztVCompliant: false,
      readyForWeaning: false,
      violations: ['Missing, non-finite or negative calf colostrum/housing telemetry; welfare check failed closed.'],
      advisories: ['Verify Brix refractometer, feeding log, and calf pen measurements.'],
    }
  }

  // Brix % approximates colostral IgG: 22% Brix ~= 50 g/L IgG
  const estimatedIgGGPerL = Number(Math.max(5, (input.colostrumBrixPct - 12) * 5.0).toFixed(1))
  const targetVolume = Math.max(25, input.calfBirthWeightKg) * 0.1
  const targetLiters = roundUp(targetVolume, 1)

  let passiveTransferStatus: CalfColostrumEvaluation['passiveTransferStatus'] = 'optimal'
  if (input.colostrumBrixPct < 18 || input.hoursSinceBirthAtFirstFeed > 6 || isBelow(input.firstFeedVolumeLiters, targetVolume * 0.7)) {
    passiveTransferStatus = 'failure_risk'
    advisories.push(`High Failure of Passive Transfer (FPT) risk: Brix ${input.colostrumBrixPct}% (~${estimatedIgGGPerL} g/L IgG), fed at ${input.hoursSinceBirthAtFirstFeed} h (${input.firstFeedVolumeLiters} L vs ${targetLiters} L target).`)
  }
  else if (input.colostrumBrixPct < 22 || input.hoursSinceBirthAtFirstFeed > 4) {
    passiveTransferStatus = 'borderline_supplement'
    advisories.push('Borderline colostrum transfer: top up with frozen >= 24% Brix bank colostrum before 6 h gut closure.')
  }

  // German TierSchNutztV §8: <= 2 wk min 1.2 m^2; 2-8 wk individual pen min 1.6 m^2 (1.8 m^2 with internal trough); > 8 wk group housing min 1.8 m^2
  const minArea = input.calfAgeWeeks <= 2
    ? 1.2
    : input.calfAgeWeeks <= 8
      ? (input.housedIndividually ? 1.6 : 1.5)
      : 1.8
  if (input.hutchOrPenAreaM2PerCalf < minArea) {
    violations.push(`Calf space (${input.hutchOrPenAreaM2PerCalf} m^2) below TierSchNutztV §8 ${minArea} m^2 minimum for week ${input.calfAgeWeeks}.`)
  }
  if (input.calfAgeWeeks > 8 && input.housedIndividually) {
    violations.push('German TierSchNutztV breach: calves older than 8 weeks must be moved from single hutches into social group housing.')
  }

  const readyForWeaning = input.calfAgeWeeks >= 8 && input.starterGrainIntakeKgPerDay >= 1.5
  return {
    estimatedIgGGPerL,
    passiveTransferStatus,
    tierSchNutztVCompliant: violations.length === 0,
    readyForWeaning,
    violations,
    advisories,
  }
}
