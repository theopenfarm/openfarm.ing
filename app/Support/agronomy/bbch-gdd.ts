/**
 * BBCH 00-99 Crop Growth Stage & Growing Degree Days (GDD) Forecaster.
 *
 * Estimates current crop phenology from accumulated thermal time above crop
 * base temperature and automatically flags flowering stages (BBCH 61-69)
 * where German `Bienenschutzverordnung` (`BienSchV`) bee locks apply.
 */

export const BBCH_CROPS = ['winter_wheat', 'oilseed_rape', 'maize', 'orchard'] as const
export type BbchCrop = typeof BBCH_CROPS[number]

export interface BbchForecastInput {
  crop: BbchCrop
  accumulatedGdd: number
}

export interface BbchStageVerdict {
  crop: BbchCrop
  accumulatedGdd: number
  bbchCode: number
  stageLabel: string
  floweringBeeLockActive: boolean
  recommendedCapability: string
  advisory: string
}

const CROP_STAGES: Record<BbchCrop, Array<{ minGdd: number, bbch: number, label: string, flowering: boolean, capability: string }>> = {
  winter_wheat: [
    { minGdd: 0, bbch: 10, label: 'Emergence (BBCH 10-13)', flowering: false, capability: 'field-mapping' },
    { minGdd: 260, bbch: 21, label: 'Tillering (BBCH 21-29)', flowering: false, capability: 'targeted-weed-control' },
    { minGdd: 520, bbch: 31, label: 'Stem elongation (BBCH 31-39)', flowering: false, capability: 'precision-fertilisation' },
    { minGdd: 860, bbch: 51, label: 'Heading / Ear emergence (BBCH 51-59)', flowering: false, capability: 'plant-disease-detection' },
    { minGdd: 1050, bbch: 65, label: 'Full flowering (BBCH 61-69)', flowering: true, capability: 'plant-disease-detection' },
    { minGdd: 1280, bbch: 75, label: 'Milk / Dough ripening (BBCH 71-87)', flowering: false, capability: 'yield-forecasting' },
    { minGdd: 1650, bbch: 89, label: 'Full maturity / Harvest ready (BBCH 89-99)', flowering: false, capability: 'yield-forecasting' },
  ],
  oilseed_rape: [
    { minGdd: 0, bbch: 12, label: 'Leaf development (BBCH 12-19)', flowering: false, capability: 'targeted-weed-control' },
    { minGdd: 350, bbch: 30, label: 'Stem elongation (BBCH 30-50)', flowering: false, capability: 'pest-monitoring' },
    { minGdd: 680, bbch: 65, label: 'Full flowering (BBCH 61-69)', flowering: true, capability: 'pest-monitoring' },
    { minGdd: 1120, bbch: 75, label: 'Pod development (BBCH 71-79)', flowering: false, capability: 'yield-forecasting' },
    { minGdd: 1500, bbch: 89, label: 'Ripening / Harvest ready (BBCH 85-89)', flowering: false, capability: 'yield-forecasting' },
  ],
  maize: [
    { minGdd: 0, bbch: 12, label: 'Emergence & 2-4 leaf (BBCH 10-14)', flowering: false, capability: 'targeted-weed-control' },
    { minGdd: 280, bbch: 16, label: '6-8 leaf stage (BBCH 16-18)', flowering: false, capability: 'precision-fertilisation' },
    { minGdd: 620, bbch: 34, label: 'Stem elongation (BBCH 31-39)', flowering: false, capability: 'irrigation-analysis' },
    { minGdd: 920, bbch: 65, label: 'Tasseling & flowering (BBCH 61-69)', flowering: true, capability: 'irrigation-analysis' },
    { minGdd: 1320, bbch: 85, label: 'Dough maturity (BBCH 83-89)', flowering: false, capability: 'yield-forecasting' },
  ],
  orchard: [
    { minGdd: 0, bbch: 53, label: 'Bud burst / Tight cluster (BBCH 53-57)', flowering: false, capability: 'frost-protection' },
    { minGdd: 210, bbch: 65, label: 'Full blossom (BBCH 61-69)', flowering: true, capability: 'frost-protection' },
    { minGdd: 480, bbch: 71, label: 'Fruit set & June drop (BBCH 71-74)', flowering: false, capability: 'plant-disease-detection' },
    { minGdd: 920, bbch: 81, label: 'Fruit ripening (BBCH 81-87)', flowering: false, capability: 'yield-forecasting' },
  ],
}

export function forecastBbchStage(input: BbchForecastInput): BbchStageVerdict {
  // An unknown crop or an unreadable degree-day sum has no stage: neither becomes wheat at 0 GDD.
  if (!Object.prototype.hasOwnProperty.call(CROP_STAGES, input.crop))
    throw new RangeError(`Unknown crop "${String(input.crop)}"; expected ${Object.keys(CROP_STAGES).join(', ')}.`)
  if (typeof input.accumulatedGdd !== 'number' || !Number.isFinite(input.accumulatedGdd) || input.accumulatedGdd < 0)
    throw new RangeError('accumulatedGdd must be a degree-day sum of 0 or more.')
  const gdd = input.accumulatedGdd
  const ladder = CROP_STAGES[input.crop]
  let matched = ladder[0]!
  for (const step of ladder) {
    if (gdd >= step.minGdd)
      matched = step
  }

  return {
    crop: input.crop,
    accumulatedGdd: Math.round(gdd),
    bbchCode: matched.bbch,
    stageLabel: matched.label,
    floweringBeeLockActive: matched.flowering,
    recommendedCapability: matched.capability,
    advisory: matched.flowering
      ? `${matched.label}: flowering active! Enforce BienSchV B1 hard-block and B2 evening-only bee protection.`
      : `${matched.label}: recommended operational focus is "${matched.capability}".`,
  }
}
