/**
 * Multi-Year Crop Rotation & Phytosanitary Break-Crop Guard (Fruchtfolge + EU GAEC 7).
 *
 * Checks proposed crop against the parcel's prior 4-5 year history for soil-borne
 * disease break intervals (oilseed rape clubroot, sugar-beet cyst nematode, potato
 * blight/nematodes, wheat-after-maize Fusarium) and EU GAEC 7 rotation compliance.
 */

export type RotationCrop = 'winter_wheat' | 'winter_barley' | 'oilseed_rape' | 'sugar_beet' | 'potato' | 'maize' | 'legumes' | 'oats'

export interface CropRotationInput {
  fieldName: string
  previousCropsOldestFirst: RotationCrop[] // e.g. ['oilseed_rape', 'winter_wheat', 'maize']
  proposedNextCrop: RotationCrop
  catchCropGrownBetween?: boolean
}

export interface CropRotationVerdict {
  fieldName: string
  proposedNextCrop: RotationCrop
  gaec7Compliant: boolean
  phytosanitaryStatus: 'healthy' | 'caution' | 'violation_break_interval'
  warnings: string[]
  recommendedAlternatives: RotationCrop[]
}

const MIN_BREAK_YEARS: Partial<Record<RotationCrop, { years: number, pest: string }>> = {
  oilseed_rape: { years: 4, pest: 'Clubroot (Kohlhernie) & Sclerotinia' },
  sugar_beet: { years: 4, pest: 'Beet cyst nematode (Heterodera schachtii)' },
  potato: { years: 4, pest: 'Potato cyst nematode & Rhizoctonia' },
  legumes: { years: 4, pest: 'Pea/bean foot rot complex' },
}

export function evaluateCropRotation(input: CropRotationInput): CropRotationVerdict {
  const history = Array.isArray(input.previousCropsOldestFirst) ? input.previousCropsOldestFirst.slice(-25) : []
  const lastCrop = history[history.length - 1]
  const prevCrop = history[history.length - 2]
  const warnings: string[] = []
  let phytosanitaryStatus: CropRotationVerdict['phytosanitaryStatus'] = 'healthy'

  // EU GAEC 7 (GLOEEZ 7): Catch crop may bridge a single year (year 2), NEVER a 3rd consecutive monoculture year.
  const thirdConsecutiveYear = lastCrop === input.proposedNextCrop && prevCrop === input.proposedNextCrop
  const gaec7Compliant = !thirdConsecutiveYear && (lastCrop !== input.proposedNextCrop || Boolean(input.catchCropGrownBetween))
  if (thirdConsecutiveYear) {
    warnings.push(`EU GAEC 7 (GLOEEZ 7): 3rd consecutive year of ${input.proposedNextCrop} is prohibited even with an intervening catch crop.`)
    phytosanitaryStatus = 'violation_break_interval'
  }
  else if (!gaec7Compliant) {
    warnings.push(`EU GAEC 7 (GLOEEZ 7): Back-to-back ${input.proposedNextCrop} without an intervening catch crop risks CAP cross-compliance penalty.`)
    phytosanitaryStatus = 'caution'
  }

  const rule = MIN_BREAK_YEARS[input.proposedNextCrop]
  if (rule) {
    const recentWindow = history.slice(-(rule.years - 1))
    if (recentWindow.includes(input.proposedNextCrop)) {
      phytosanitaryStatus = 'violation_break_interval'
      warnings.push(`Break-crop violation: ${input.proposedNextCrop} requires a ${rule.years}-year break to suppress ${rule.pest}.`)
    }
  }

  if (input.proposedNextCrop === 'winter_wheat' && lastCrop === 'maize') {
    if (phytosanitaryStatus === 'healthy')
      phytosanitaryStatus = 'caution'
    warnings.push('Winter wheat after maize carries high Fusarium head-blight & DON mycotoxin risk: shred/bury stubble cleanly and pick a resistant variety.')
  }

  const recentSet = new Set(history.slice(-3))
  const candidates: RotationCrop[] = ['legumes', 'oats', 'winter_barley', 'winter_wheat', 'maize', 'oilseed_rape']
  const recommendedAlternatives = candidates
    .filter(c => c !== input.proposedNextCrop && c !== lastCrop && !recentSet.has(c))
    .slice(0, 3)

  return {
    fieldName: input.fieldName.trim().slice(0, 120),
    proposedNextCrop: input.proposedNextCrop,
    gaec7Compliant,
    phytosanitaryStatus,
    warnings: warnings.length > 0 ? warnings : ['Proposed rotation satisfies phytosanitary break intervals and EU GAEC 7.'],
    recommendedAlternatives,
  }
}
