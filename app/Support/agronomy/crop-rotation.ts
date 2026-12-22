/**
 * Crop rotation check for one field: break intervals against soil-borne disease, and
 * the field-level part of GLOEZ 7 (EU GAEC 7).
 *
 * GLOEZ 7 in Germany (GAPKondV sec. 18, gesetze-im-internet.de, checked 2026-12-22):
 * every arable field must carry at least two different main crops within three
 * consecutive years, and on at least 33 % of the holding's arable land the main crop
 * must change every year, or a catch crop must stand until 31 December before the same
 * crop follows. The second part is a share of the whole holding, so a repeat without a
 * catch crop cannot be judged from one field. Holdings up to 10 ha of arable and some
 * crops are exempt; the check does not know the holding and says so.
 */

export const ROTATION_CROPS = ['winter_wheat', 'winter_barley', 'oilseed_rape', 'sugar_beet', 'potato', 'maize', 'legumes', 'oats'] as const
export type RotationCrop = typeof ROTATION_CROPS[number]

export interface CropRotationInput {
  fieldName: string
  /** One main crop per year, last year last, e.g. ['oilseed_rape', 'winter_wheat', 'maize']. */
  previousCropsOldestFirst: RotationCrop[]
  proposedNextCrop: RotationCrop
  /** A catch crop stood between last year's crop and the proposed one until 31 December. */
  catchCropGrownBetween?: boolean
}

export interface CropRotationVerdict {
  fieldName: string
  proposedNextCrop: RotationCrop
  yearsOfHistory: number
  /** null when this field's history cannot decide it. */
  gaec7Compliant: boolean | null
  phytosanitaryStatus: 'healthy' | 'caution' | 'violation_break_interval' | 'not_assessed'
  warnings: string[]
  recommendedAlternatives: RotationCrop[]
}

const MIN_BREAK_YEARS: Partial<Record<RotationCrop, { years: number, pest: string }>> = {
  oilseed_rape: { years: 4, pest: 'Clubroot (Kohlhernie) & Sclerotinia' },
  sugar_beet: { years: 4, pest: 'Beet cyst nematode (Heterodera schachtii)' },
  potato: { years: 4, pest: 'Potato cyst nematode & Rhizoctonia' },
  legumes: { years: 4, pest: 'Pea/bean foot rot complex' },
}

/** Years of history the GLOEZ 7 check needs: the proposed crop is the third year. */
const GAEC7_HISTORY_YEARS = 2

export function evaluateCropRotation(input: CropRotationInput): CropRotationVerdict {
  const history = Array.isArray(input.previousCropsOldestFirst) ? input.previousCropsOldestFirst.slice(-25) : []
  const next = input.proposedNextCrop
  const lastCrop = history[history.length - 1]
  const prevCrop = history[history.length - 2]
  const warnings: string[] = []

  const rule = MIN_BREAK_YEARS[next]
  const breakYears = rule ? rule.years - 1 : 1
  const breakViolated = rule !== undefined && history.slice(-breakYears).includes(next)
  let phytosanitaryStatus: CropRotationVerdict['phytosanitaryStatus'] = 'healthy'
  if (breakViolated) {
    phytosanitaryStatus = 'violation_break_interval'
    warnings.push(`Break-crop violation: ${next} requires a ${rule!.years}-year break to suppress ${rule!.pest}.`)
  }
  else if (history.length < breakYears) {
    phytosanitaryStatus = 'not_assessed'
    warnings.push(`Break interval not assessed: ${next} needs ${breakYears} year(s) of crop history, ${history.length} given.`)
  }

  let gaec7Compliant: boolean | null = null
  if (history.length < GAEC7_HISTORY_YEARS) {
    warnings.push(`GLOEZ 7 (GAEC 7) not assessed: it needs the main crops of the last ${GAEC7_HISTORY_YEARS} years, ${history.length} given.`)
  }
  else if (lastCrop === next && prevCrop === next) {
    gaec7Compliant = false
    phytosanitaryStatus = 'violation_break_interval'
    warnings.push(`GLOEZ 7 (GAEC 7): a third consecutive year of ${next} is not allowed, with or without a catch crop.`)
  }
  else if (lastCrop === next && input.catchCropGrownBetween !== true) {
    warnings.push(`GLOEZ 7 (GAEC 7): ${next} after ${next} without a catch crop until 31 December only fits if the main crop changes on at least 33 % of the holding's arable land. Check the holding as a whole.`)
    if (phytosanitaryStatus === 'healthy')
      phytosanitaryStatus = 'caution'
  }
  else {
    gaec7Compliant = true
  }

  if (next === 'winter_wheat' && lastCrop === 'maize') {
    if (phytosanitaryStatus === 'healthy')
      phytosanitaryStatus = 'caution'
    warnings.push('Winter wheat after maize carries high Fusarium head-blight & DON mycotoxin risk: shred/bury stubble cleanly and pick a resistant variety.')
  }

  // Alternatives lean on the same history: without it there is nothing to recommend from.
  const recentSet = new Set(history.slice(-3))
  const candidates: RotationCrop[] = ['legumes', 'oats', 'winter_barley', 'winter_wheat', 'maize', 'oilseed_rape']
  const recommendedAlternatives = history.length < 3
    ? []
    : candidates.filter(c => c !== next && !recentSet.has(c)).slice(0, 3)

  return {
    fieldName: input.fieldName.trim().slice(0, 120),
    proposedNextCrop: next,
    yearsOfHistory: history.length,
    gaec7Compliant,
    phytosanitaryStatus,
    warnings: warnings.length > 0 ? warnings : ['Proposed rotation keeps the break intervals and the field rule of GLOEZ 7 (GAEC 7).'],
    recommendedAlternatives,
  }
}
