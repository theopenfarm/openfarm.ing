import type { SeasonValues } from '../agronomy/field-seasons'

/** Purposes older demonstration flights were filed under, and the capability each of them is today. */
export const DEMO_PURPOSES: Readonly<Record<string, string>> = {
  'nutrient-status': 'precision-fertilisation',
  'crop-scouting': 'pest-monitoring',
  'irrigation-planning': 'irrigation-analysis',
  'weed-mapping': 'targeted-weed-control',
}

/** The capabilities an arable demonstration holding has, and how often each would be flown. */
export const DEMO_CAPABILITIES: ReadonlyArray<readonly [slug: string, days: number]> = [
  ['targeted-weed-control', 14],
  ['plant-disease-detection', 14],
  ['pest-monitoring', 21],
  ['precision-fertilisation', 30],
  ['yield-forecasting', 30],
]

type Season = Omit<SeasonValues, 'year' | 'crop'>
const season = (yield_t_ha: number, price_eur_t: number, seed: number, fertiliser: number, protection: number, machinery: number): Season =>
  ({ yield_t_ha, price_eur_t, seed_eur_ha: seed, fertiliser_eur_ha: fertiliser, protection_eur_ha: protection, machinery_eur_ha: machinery, other_eur_ha: 35 })

/** What a season of each crop looks like. Made up, in the range such crops lie in. */
export const DEMO_CROPS: Readonly<Record<string, Season>> = {
  'winter wheat': season(7.9, 205, 95, 260, 185, 390),
  'winter barley': season(7.4, 185, 90, 215, 150, 370),
  'spring oats': season(5.3, 195, 80, 130, 75, 340),
  'oilseed rape': season(3.8, 460, 85, 275, 230, 380),
  'grain maize': season(9.8, 190, 215, 235, 110, 430),
  'sugar beet': season(76, 34, 290, 240, 380, 560),
}

/** The crop that stood on a field before each crop. */
export const DEMO_CROP_BEFORE: Readonly<Record<string, string>> = {
  'winter wheat': 'oilseed rape',
  'oilseed rape': 'winter barley',
  'winter barley': 'winter wheat',
  'spring oats': 'winter wheat',
  'grain maize': 'winter wheat',
  'sugar beet': 'winter wheat',
}

/** Findings that do not occur in a crop, and what the crop has instead. */
export const DEMO_FINDINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'spring oats': { 'Septoria tritici': 'Oat leaf spot', 'Yellow rust': 'Crown rust', 'Cabbage stem flea beetle': 'Frit fly' },
  'oilseed rape': { 'Septoria tritici': 'Phoma stem canker', 'Yellow rust': 'Light leaf spot' },
  'grain maize': { 'Septoria tritici': 'Northern corn leaf blight', 'Yellow rust': 'Common rust', 'Powdery mildew': 'Eyespot', 'Cabbage stem flea beetle': 'European corn borer' },
  'sugar beet': { 'Septoria tritici': 'Cercospora leaf spot', 'Yellow rust': 'Beet rust', 'Cabbage stem flea beetle': 'Beet flea beetle' },
  'winter wheat': { 'Cabbage stem flea beetle': 'Cereal leaf beetle' },
}
