/**
 * Cover-Crop Biological N-Fixation, Winter Nitrate Catch-Crop Uptake,
 * EU GAEC 6 Soil-Cover Compliance & Earthworm Soil-Biology Index.
 */

import { AssessmentRefusal } from '../assessment-refusal'

export interface CoverCropBiologyInput {
  legumeSharePct: number
  biomassDryMatterTonnesPerHa: number
  sowingDateIso: string
  terminationDateIso: string
  winterMinTempC: number
  frostSensitiveMix: boolean
  earthwormsPerM2: number
  soilOrganicMatterPct: number
}

export interface CoverCropBiologyEvaluation {
  gaec6Compliant: boolean
  estimatedNFixationKgPerHa: number
  nitrateCatchUptakeKgPerHa: number
  winterkillLikely: boolean
  soilBiologyGrade: 'excellent' | 'healthy' | 'depleted'
  notes: string[]
}

export function evaluateCoverCropBiology(input: CoverCropBiologyInput): CoverCropBiologyEvaluation {
  const notes: string[] = []
  // Every figure is the field's own; one that cannot be read is refused rather than graded.
  const figures = [input.legumeSharePct, input.biomassDryMatterTonnesPerHa, input.winterMinTempC, input.earthwormsPerM2, input.soilOrganicMatterPct]
  if (!figures.every(v => typeof v === 'number' && Number.isFinite(v))
    || input.legumeSharePct < 0 || input.legumeSharePct > 100 || input.biomassDryMatterTonnesPerHa < 0
    || input.earthwormsPerM2 < 0 || input.soilOrganicMatterPct < 0 || input.soilOrganicMatterPct > 100)
    throw new AssessmentRefusal('Cover crop figures must be numbers: legume share 0-100 %, biomass, winter minimum, earthworms and organic matter of 0 or more.')
  const sowMs = Date.parse(input.sowingDateIso)
  const termMs = Date.parse(input.terminationDateIso)
  if (!Number.isFinite(sowMs) || !Number.isFinite(termMs))
    throw new AssessmentRefusal('Give the sowing and termination dates as ISO dates.')
  const coverDays = Number.isFinite(sowMs) && Number.isFinite(termMs)
    ? Math.max(0, Math.round((termMs - sowMs) / 86_400_000))
    : 0

  // EU GAEC 6 minimum winter soil cover window (German GAP: strictly 15 Nov through 15 Jan, >= 60 days cover)
  let gaec6Compliant = false
  if (Number.isFinite(sowMs) && Number.isFinite(termMs) && termMs >= sowMs) {
    const sowYear = new Date(sowMs).getUTCFullYear()
    const windowStartMs = Date.UTC(sowYear, 10, 15) // Nov 15 of sowYear
    const windowEndMs = Date.UTC(sowYear + 1, 0, 15) // Jan 15 of sowYear + 1
    gaec6Compliant = coverDays >= 60 && sowMs <= windowStartMs && termMs >= windowEndMs
  }
  if (!gaec6Compliant) {
    notes.push(`Cover duration (${coverDays} d) does not span the mandatory EU GAEC 6 winter soil-cover window (15 Nov through 15 Jan).`)
  }

  const dmT = Math.max(0, input.biomassDryMatterTonnesPerHa)
  const legumeFrac = Math.max(0, Math.min(100, input.legumeSharePct)) / 100
  // Legumes fix ~24 kg N per tonne of legume dry matter
  const estimatedNFixationKgPerHa = Number((dmT * legumeFrac * 24).toFixed(1))
  // Non-legume catch crops capture ~22 kg NO3-N per tonne DM against winter leaching
  const nitrateCatchUptakeKgPerHa = Number((dmT * (1 - legumeFrac) * 22 + dmT * legumeFrac * 8).toFixed(1))

  const winterkillLikely = input.frostSensitiveMix && input.winterMinTempC <= -6
  if (!winterkillLikely && !input.frostSensitiveMix) {
    notes.push('Winter-hardy cover mix will survive frost: plan shallow spring mulching/crimping without broad-spectrum herbicide.')
  }

  let soilBiologyGrade: CoverCropBiologyEvaluation['soilBiologyGrade'] = 'healthy'
  if (input.earthwormsPerM2 >= 120 && input.soilOrganicMatterPct >= 3.0) {
    soilBiologyGrade = 'excellent'
  }
  else if (input.earthwormsPerM2 < 45 || input.soilOrganicMatterPct < 1.8) {
    soilBiologyGrade = 'depleted'
    notes.push(`Low earthworm count (${input.earthwormsPerM2}/m^2) or SOM (${input.soilOrganicMatterPct}%): reduce tillage depth and retain straw/compost.`)
  }

  return {
    gaec6Compliant,
    estimatedNFixationKgPerHa,
    nitrateCatchUptakeKgPerHa,
    winterkillLikely,
    soilBiologyGrade,
    notes,
  }
}
