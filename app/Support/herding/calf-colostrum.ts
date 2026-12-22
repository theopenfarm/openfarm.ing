/**
 * Calf Colostrum Immunity (Brix >= 22% / IgG), Weaning Readiness
 * & German TierSchNutztV §§ 8-10 Calf Housing Welfare Guard.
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
  /** Decides the floor of a group pen (§ 10(1)). Without it, calves over 8 weeks are held to the heaviest class. */
  liveWeightKg?: number
}

export interface CalfColostrumEvaluation {
  estimatedIgGGPerL: number
  passiveTransferStatus: 'optimal' | 'borderline_supplement' | 'failure_risk'
  tierSchNutztVCompliant: boolean
  readyForWeaning: boolean
  violations: string[]
  advisories: string[]
}

/** TierSchNutztV § 10(1): m^2 for each calf in a group. 150 kg stands in two classes, so it takes the larger floor. */
function groupAreaM2(liveWeightKg: number | undefined, ageWeeks: number): number {
  if (liveWeightKg === undefined)
    return ageWeeks <= 8 ? 1.5 : 1.8
  if (liveWeightKg < 150)
    return 1.5
  return liveWeightKg <= 220 ? 1.7 : 1.8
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
    || (input.liveWeightKg !== undefined && !(input.liveWeightKg > 0))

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

  // A single box is 1.2 m^2 up to 2 weeks of age and 1.6 m^2 up to 8 (1.8 with the trough inside). Groups go by weight (§ 10).
  const inGroup = !input.housedIndividually || input.calfAgeWeeks > 8
  const minArea = inGroup ? groupAreaM2(input.liveWeightKg, input.calfAgeWeeks) : input.calfAgeWeeks <= 2 ? 1.2 : 1.6
  if (inGroup) {
    if (input.liveWeightKg === undefined && input.calfAgeWeeks > 8)
      advisories.push('Give the live weight: a calf in a group needs 1.5 m^2 below 150 kg, 1.7 m^2 up to 220 kg and 1.8 m^2 above. Without it 1.8 m^2 is used.')
    if (input.calfAgeWeeks > 2)
      advisories.push(`A pen for up to three calves needs ${input.calfAgeWeeks > 8 ? 6 : 4.5} m^2 in all at this age (TierSchNutztV § 10(2)).`)
  }
  if (input.hutchOrPenAreaM2PerCalf < minArea) {
    violations.push(`Calf space (${input.hutchOrPenAreaM2PerCalf} m^2) below TierSchNutztV ${inGroup ? '§10' : '§8'} ${minArea} m^2 minimum for week ${input.calfAgeWeeks}.`)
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
