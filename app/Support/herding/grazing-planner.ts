/**
 * Pasture Biomass, Rotational Grazing Carrying Capacity & Stocking Density (GVE/ha) Planner.
 *
 * Computes available paddock grazing days from dry-matter biomass cover, herd GVE
 * (Grossvieheinheiten = 500 kg liveweight unit), and checks German DueV 170 kg N/ha
 * organic manure ceiling (~2.0 GVE/ha equivalent).
 */

import { AssessmentRefusal } from '../assessment-refusal'
import { isAbove, roundDown, roundUp } from '../limits'

export interface GrazingPlanInput {
  paddockName: string
  paddockHectares: number
  preGrazingCoverKgDmHa: number
  targetResidualKgDmHa: number
  dailyGrowthKgDmHa: number
  headCount: number
  averageLiveweightKg: number
  intakePctLiveweight: number
  startDateIso?: string
  /** The holding's grassland (ha), over which the mob's nitrogen of the whole year is averaged for the 170 kg limit (DueV sec. 6(4)). */
  holdingGrasslandHectares?: number
  /**
   * Days a year the herd grazes this paddock, 365 when left out. They say what this paddock gets, not whether
   * the holding keeps the limit: the rest of the year's nitrogen falls somewhere too.
   */
  annualGrazingDaysOnPaddock?: number
}

export interface GrazingPlanVerdict {
  paddockName: string
  paddockHectares: number
  herdGve: number
  stockingDensityGveHa: number
  estimatedAnnualOrganicNKgHa: number
  /** Null when the limit is only broken if the herd never leaves this paddock, and nobody gave the holding's grassland. */
  duev170Compliant: boolean | null
  availableBiomassKgDm: number
  herdDailyDemandKgDm: number
  grazingDaysAvailable: number
  recommendedNextMoveDate: string
  overgrazingRisk: 'low' | 'moderate' | 'high_move_now'
  advisory: string
}

export function planRotationalGrazing(input: GrazingPlanInput): GrazingPlanVerdict {
  const { paddockHectares: ha, preGrazingCoverKgDmHa: preCover, dailyGrowthKgDmHa: dailyGrowth, averageLiveweightKg: avgWeight, intakePctLiveweight: intakePct } = input
  const validCore = [ha, avgWeight, intakePct].every(v => Number.isFinite(v) && v > 0)
    && [preCover, input.targetResidualKgDmHa, dailyGrowth].every(v => Number.isFinite(v) && v >= 0)
    && Number.isFinite(input.headCount) && input.headCount >= 1

  if (!validCore) {
    return {
      paddockName: String(input.paddockName ?? '').trim().slice(0, 120),
      paddockHectares: 0,
      herdGve: 0,
      stockingDensityGveHa: 0,
      estimatedAnnualOrganicNKgHa: 999,
      duev170Compliant: false,
      availableBiomassKgDm: 0,
      herdDailyDemandKgDm: 0,
      grazingDaysAvailable: 0,
      recommendedNextMoveDate: new Date().toISOString().slice(0, 10),
      overgrazingRisk: 'high_move_now',
      advisory: 'Fail-closed grazing guard: missing or unreadable paddock area, cover, residual, growth, head count, liveweight or intake.',
    }
  }

  // Grazing below 800 kg DM/ha damages the sward, whatever residual was asked for.
  const residual = Math.max(800, input.targetResidualKgDmHa)
  const head = Math.ceil(input.headCount)

  const rawGve = (head * avgWeight) / 500
  const herdGve = roundUp(rawGve, 2)
  const stockingDensityGveHa = roundUp(rawGve / ha, 2)
  // 1 GVE produces ~85 kg N/year. With the holding's grassland the limit is judged on the average over it, for the
  // whole year. Without it, a herd that stays on this paddock all year is the worst case.
  const holdingKnown = Number.isFinite(Number(input.holdingGrasslandHectares)) && Number(input.holdingGrasslandHectares) > 0
  const holdingHa = holdingKnown ? Math.max(ha, Number(input.holdingGrasslandHectares)) : ha
  const annualDays = Number.isFinite(Number(input.annualGrazingDaysOnPaddock)) && Number(input.annualGrazingDaysOnPaddock) >= 0
    ? Math.min(365, Number(input.annualGrazingDaysOnPaddock))
    : 365
  const wholeYearN = (rawGve / holdingHa) * 85
  const rawOrganicN = holdingKnown ? wholeYearN : wholeYearN * (annualDays / 365)
  const estimatedAnnualOrganicNKgHa = roundUp(rawOrganicN, 1)
  const duev170Compliant = !isAbove(wholeYearN, 170) ? true : holdingKnown || annualDays === 365 ? false : null

  const netCoverPerHa = Math.max(0, preCover - residual)
  const rawDailyDemand = head * avgWeight * (intakePct / 100)
  const availableBiomassKgDm = roundDown(netCoverPerHa * ha, 0)
  const herdDailyDemandKgDm = roundUp(rawDailyDemand, 1)
  const netDailyDrawKgDm = Math.max(1, rawDailyDemand - dailyGrowth * ha * 0.5)

  // Cap grazingDaysAvailable to 3650 days (10 years) before Date math to prevent RangeError on Invalid Date.
  const rawGrazingDays = Math.min(3650, (netCoverPerHa * ha) / netDailyDrawKgDm)
  const grazingDaysAvailable = roundDown(rawGrazingDays, 1)

  const startMs = input.startDateIso ? Date.parse(input.startDateIso) : Date.now()
  if (!Number.isFinite(startMs))
    throw new AssessmentRefusal('The grazing start date cannot be read.')
  const nextMoveMs = startMs + Math.floor(rawGrazingDays) * 86_400_000
  const recommendedNextMoveDate = new Date(nextMoveMs).toISOString().slice(0, 10)

  let overgrazingRisk: GrazingPlanVerdict['overgrazingRisk'] = 'low'
  let advisory = `Paddock supports ~${grazingDaysAvailable} grazing day(s) before reaching ${residual} kg DM/ha residual.`

  if (rawGrazingDays < 1.5) {
    overgrazingRisk = 'high_move_now'
    advisory = `Cover (${preCover} kg DM/ha) is near or below target residual (${residual} kg DM/ha): rotate herd to next paddock immediately.`
  }
  else if (rawGrazingDays < 3) {
    overgrazingRisk = 'moderate'
    advisory = `Less than 3 grazing days remaining (${grazingDaysAvailable}d): prepare autonomous herding move for ${recommendedNextMoveDate}.`
  }

  if (duev170Compliant === null)
    advisory += ' Whether the holding keeps the DueV limit of 170 kg N/ha was not assessed: give its grassland (holdingGrasslandHectares).'

  return {
    paddockName: String(input.paddockName ?? '').trim().slice(0, 120),
    paddockHectares: ha,
    herdGve,
    stockingDensityGveHa,
    estimatedAnnualOrganicNKgHa,
    duev170Compliant,
    availableBiomassKgDm,
    herdDailyDemandKgDm,
    grazingDaysAvailable,
    recommendedNextMoveDate,
    overgrazingRisk,
    advisory,
  }
}
