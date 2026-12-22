/**
 * German CAP eco-scheme (Oeko-Regelungen, OER 1a to 6) payment estimate.
 *
 * The amounts change every application year, so each year has its own row with its status
 * and source, and a year without a row is refused rather than paid at another year's rate.
 * Planned amounts are in GAPDZV annex 4; the final ones are announced each autumn in the
 * Bundesanzeiger once the applications are counted.
 */

export interface EcoSchemeRates {
  /** `final` once announced in the Bundesanzeiger, `planned` while only GAPDZV annex 4 names it. */
  status: 'planned' | 'final'
  source: string
  /** EUR/ha for up to 1 % of the arable land, the next 1 %, and the rest. */
  fallow: readonly [number, number, number]
  diverseCrops: number
  agroforestryStrips: number
  extensiveGrassland: number
  /** EUR/ha without chemical crop protection: summer and permanent crops, then grass and fodder. */
  pesticideFree: readonly [number, number]
}

// Checked 2026-12-22. 2023, 2025 and 2026 were read in the Bundesanzeiger. The 2024 notice was read in a
// reprint only; its amounts are all 1.0852 times the planned ones of annex 4, as one common factor should give.
const ECO_SCHEME_RATES: Readonly<Record<number, EcoSchemeRates>> = {
  2023: { status: 'final', source: 'BAnz AT 08.12.2023 B5', fallow: [1690, 650, 390], diverseCrops: 58.5, agroforestryStrips: 78, extensiveGrassland: 149.5, pesticideFree: [169, 65] },
  2024: { status: 'final', source: 'BAnz AT 29.11.2024 B3', fallow: [1410.83, 542.62, 325.57], diverseCrops: 65.11, agroforestryStrips: 217.05, extensiveGrassland: 108.52, pesticideFree: [162.78, 54.26] },
  2025: { status: 'final', source: 'BAnz AT 01.12.2025 B6', fallow: [1300, 500, 300], diverseCrops: 60, agroforestryStrips: 200, extensiveGrassland: 100, pesticideFree: [150, 50] },
  2026: { status: 'final', source: 'BAnz AT 09.12.2026 B2', fallow: [1300, 500, 300], diverseCrops: 60, agroforestryStrips: 600, extensiveGrassland: 100, pesticideFree: [150, 50] },
}

export const ECO_SCHEME_YEARS: readonly number[] = Object.keys(ECO_SCHEME_RATES).map(Number).sort((a, b) => a - b)

/** The given year when its amounts are known, otherwise the last year before it that has them. */
export function latestEcoSchemeYear(year: number): number {
  return ECO_SCHEME_YEARS.filter(known => known <= year).at(-1) ?? ECO_SCHEME_YEARS[0]!
}

/**
 * Fallow arable land OER 1a pays for (GAPDZV annex 5 no. 1.1): any area from 0.1 ha up to
 * 8 % of the arable land. There is no minimum share. A holding with more than 10 ha of
 * arable land may always bring in one hectare, even where that is more than 8 %.
 */
export function oz1aPayableHectares(arableHectares: number, fallowHectares: number): number {
  if (!(arableHectares > 0) || !(fallowHectares >= 0.1))
    return 0
  return Math.min(fallowHectares, Math.max(arableHectares * 0.08, arableHectares > 10 ? 1 : 0))
}

export interface GapSubsidyInput {
  farmName: string
  applicationYear: number
  arableHectares: number
  /** Fallow arable land without fertiliser or pesticides, all year (OER 1a). */
  nonProductiveStripHectares?: number
  /** At least five main crops, each on 10 to 30 %, at least 10 % legumes, at most 66 % cereals (OER 2). */
  diverseCropRotationEligible?: boolean
  /** The holding's whole permanent grassland, managed extensively (OER 4). */
  extensiveGrasslandHectares?: number
  /** Summer crops, legumes, root crops, vegetables and permanent crops without chemical crop protection (OER 6). Winter cereals do not count. */
  chemicalFreeArableHectares?: number
  /** Grass and fodder legumes on arable land without chemical crop protection (OER 6, second amount). */
  chemicalFreeFodderHectares?: number
  /** Area of the woody strips themselves, not of the field they stand on (OER 3). */
  agroforestryHectares?: number
}

export interface GapMeasureBreakdown {
  code: string
  label: string
  eligibleHectares: number
  rateEurPerHa: number
  estimatedAnnualEur: number
}

export interface GapSubsidyEstimate {
  farmName: string
  scheme: 'EU CAP / DE GAP Öko-Regelungen (indicative)'
  applicationYear: number
  rateStatus: EcoSchemeRates['status']
  rateSource: string
  totalEstimatedAnnualEur: number
  measures: GapMeasureBreakdown[]
  /** Conditions the estimate takes as met, because it cannot check them. */
  conditionsNotChecked: string[]
}

function area(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export function estimateGapEcoSchemeSubsidies(input: GapSubsidyInput): GapSubsidyEstimate {
  const rates = ECO_SCHEME_RATES[input.applicationYear]
  if (!rates)
    throw new RangeError(`No eco-scheme amounts on record for ${input.applicationYear}; known years: ${ECO_SCHEME_YEARS.join(', ')}.`)

  const measures: GapMeasureBreakdown[] = []
  const add = (code: string, label: string, hectares: number, eur: number) => {
    if (hectares > 0) {
      measures.push({
        code,
        label,
        eligibleHectares: Math.round(hectares * 100) / 100,
        rateEurPerHa: Math.round((eur / hectares) * 100) / 100,
        estimatedAnnualEur: Math.round(eur),
      })
    }
  }

  const arable = area(input.arableHectares)
  const fallow = area(input.nonProductiveStripHectares)
  const paidFallow = oz1aPayableHectares(arable, fallow)
  // Up to a hectare that is paid although it exceeds 8 % of the arable land gets the first amount throughout (annex 4).
  const tier1 = paidFallow > arable * 0.08 ? paidFallow : Math.min(paidFallow, arable * 0.01)
  const tier2 = Math.min(paidFallow - tier1, arable * 0.01)
  const tier3 = paidFallow - tier1 - tier2
  add('ÖR 1a', `Fallow arable land (${rates.fallow.join(' / ')} EUR/ha by share)`, paidFallow, tier1 * rates.fallow[0] + tier2 * rates.fallow[1] + tier3 * rates.fallow[2])

  // Fallow land counts for neither OER 2 nor OER 6.
  const cropped = Math.max(0, arable - fallow)
  if (input.diverseCropRotationEligible === true)
    add('ÖR 2', 'Diverse crops (five or more main crops with legumes)', cropped, cropped * rates.diverseCrops)

  const strips = area(input.agroforestryHectares)
  add('ÖR 3', 'Agroforestry, area of the woody strips', strips, strips * rates.agroforestryStrips)

  const grassland = area(input.extensiveGrasslandHectares)
  add('ÖR 4', 'Extensive management of all permanent grassland', grassland, grassland * rates.extensiveGrassland)

  const pesticideFree = Math.min(cropped, area(input.chemicalFreeArableHectares))
  add('ÖR 6', 'Summer and permanent crops without chemical crop protection', pesticideFree, pesticideFree * rates.pesticideFree[0])
  const pesticideFreeFodder = Math.min(cropped - pesticideFree, area(input.chemicalFreeFodderHectares))
  add('ÖR 6', 'Grass and fodder crops without chemical crop protection', pesticideFreeFodder, pesticideFreeFodder * rates.pesticideFree[1])

  return {
    farmName: input.farmName,
    scheme: 'EU CAP / DE GAP Öko-Regelungen (indicative)',
    applicationYear: input.applicationYear,
    rateStatus: rates.status,
    rateSource: rates.source,
    totalEstimatedAnnualEur: measures.reduce((sum, m) => sum + m.estimatedAnnualEur, 0),
    measures,
    conditionsNotChecked: [
      'Every condition of GAPDZV annex 5 is taken as met: the crops and shares for ÖR 2, the crops and dates for ÖR 6, stocking for ÖR 4, and 0.1 ha as the smallest fallow area for ÖR 1a.',
      'Combining measures on the same area is limited by law; the paying agency decides.',
    ],
  }
}
