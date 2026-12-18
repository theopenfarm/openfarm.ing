/**
 * Calf Colostrum Immunity (Brix >= 22% / IgG), Weaning Readiness
 * & German TierSchNutztV Calf Housing Welfare Guard.
 */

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

  // Brix % approximates colostral IgG: 22% Brix ~= 50 g/L IgG
  const estimatedIgGGPerL = Number(Math.max(5, (input.colostrumBrixPct - 12) * 5.0).toFixed(1))
  const targetLiters = Number((Math.max(25, input.calfBirthWeightKg) * 0.1).toFixed(1))

  let passiveTransferStatus: CalfColostrumEvaluation['passiveTransferStatus'] = 'optimal'
  if (input.colostrumBrixPct < 18 || input.hoursSinceBirthAtFirstFeed > 6 || input.firstFeedVolumeLiters < targetLiters * 0.7) {
    passiveTransferStatus = 'failure_risk'
    advisories.push(`High Failure of Passive Transfer (FPT) risk: Brix ${input.colostrumBrixPct}% (~${estimatedIgGGPerL} g/L IgG), fed at ${input.hoursSinceBirthAtFirstFeed} h (${input.firstFeedVolumeLiters} L vs ${targetLiters} L target).`)
  }
  else if (input.colostrumBrixPct < 22 || input.hoursSinceBirthAtFirstFeed > 4) {
    passiveTransferStatus = 'borderline_supplement'
    advisories.push('Borderline colostrum transfer: top up with frozen >= 24% Brix bank colostrum before 6 h gut closure.')
  }

  // German TierSchNutztV §5-§10: individual housing forbidden after week 8; min 1.5-1.8 m^2 per calf
  const minArea = input.calfAgeWeeks <= 2 ? 1.2 : input.calfAgeWeeks <= 8 ? 1.5 : 1.8
  if (input.hutchOrPenAreaM2PerCalf < minArea) {
    violations.push(`Calf space (${input.hutchOrPenAreaM2PerCalf} m^2) below TierSchNutztV ${minArea} m^2 minimum for week ${input.calfAgeWeeks}.`)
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
