import type { FieldSeasonRow } from './field-seasons'

/** What stood on each field in each year, side by side: a rotation is read across, not down a list. */

export const CROP_FAMILIES = ['cereal', 'maize', 'oilseed', 'root', 'legume', 'grass', 'other'] as const
export type CropFamily = typeof CROP_FAMILIES[number]

/** Crop names are typed by hand, in any of the three languages of the site. The first match wins, so ryegrass is grass. */
const FAMILY_WORDS: ReadonlyArray<readonly [CropFamily, RegExp]> = [
  ['grass', /grass|gras\b|grasland|meadow|pasture|\bley\b|wiese|weide|grünland/],
  ['maize', /maize|ma[iï]s|\bcorn\b/],
  ['legume', /\bpeas?\b|bean|lupin|clover|lucerne|alfalfa|soy|erbse|bohne|klee|luzern|soja|erwt|bonen|klaver/],
  ['oilseed', /\brape|canola|sunflower|linseed|mustard|raps|sonnenblume|\blein|senf|koolzaad|zonnebloem|vlas|mosterd/],
  ['root', /beet|potato|carrot|onion|rübe|kartoffel|möhre|karotte|zwiebel|biet|aardappel|wortel|\buien\b/],
  ['cereal', /wheat|barley|\boats?\b|\brye\b|triticale|spelt|weizen|gerste|hafer|roggen|dinkel|tarwe|gerst|haver|rogge/],
]

export function cropFamily(crop: string): CropFamily {
  const name = crop.toLowerCase()
  return FAMILY_WORDS.find(([, words]) => words.test(name))?.[0] ?? 'other'
}

export interface RotationCrop {
  crop: string
  family: CropFamily
  yieldTHa: number | null
  /** Of the best harvest of the same crop on the holding, in percent; null without two to compare. */
  share: number | null
  /** The same crop stood here the year before. */
  repeated: boolean
}
export interface RotationRow { fieldId: number, name: string, years: RotationCrop[][] }
export interface Rotation { years: number[], rows: RotationRow[], families: CropFamily[], repeated: number }

const YEARS_SHOWN = 5

export function rotationGrid(seasons: readonly FieldSeasonRow[], fields: ReadonlyMap<number, string>): Rotation {
  const mine = seasons.filter(season => fields.has(season.fieldId))
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const newest = Math.max(...mine.map(season => season.year))
  const oldest = Math.max(newest - YEARS_SHOWN + 1, Math.min(...mine.map(season => season.year)))
  const years = mine.length ? Array.from({ length: newest - oldest + 1 }, (_, i) => oldest + i) : []
  const rows = [...fields].filter(([id]) => mine.some(season => season.fieldId === id)).map(([fieldId, name]): RotationRow => ({
    fieldId,
    name,
    years: years.map(year => mine.filter(season => season.fieldId === fieldId && season.year === year).map((season): RotationCrop => {
      const harvests = mine.filter(other => same(other.crop, season.crop) && other.yield_t_ha !== null).map(other => other.yield_t_ha!)
      const best = Math.max(...harvests)
      return {
        crop: season.crop,
        family: cropFamily(season.crop),
        yieldTHa: season.yield_t_ha,
        share: season.yield_t_ha !== null && harvests.length > 1 && best > 0 ? Math.round(season.yield_t_ha / best * 100) : null,
        repeated: mine.some(other => other.fieldId === fieldId && other.year === year - 1 && same(other.crop, season.crop)),
      }
    })),
  }))
  const shown = rows.flatMap(row => row.years.flat())
  return { years, rows, families: CROP_FAMILIES.filter(family => shown.some(crop => crop.family === family)), repeated: shown.filter(crop => crop.repeated).length }
}
