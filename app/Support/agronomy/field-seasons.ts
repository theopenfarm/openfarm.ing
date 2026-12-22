import { db, sqliteWriteOptions } from '@stacksjs/database'
import { inTransaction } from '../transaction'

/** What a season costs, in euro per hectare. "Other" is the only one a season can do without. */
export const SEASON_COSTS = ['seed_eur_ha', 'fertiliser_eur_ha', 'protection_eur_ha', 'machinery_eur_ha', 'other_eur_ha'] as const
export const SEASON_FIGURES = ['yield_t_ha', 'price_eur_t', ...SEASON_COSTS] as const
export type SeasonFigure = typeof SEASON_FIGURES[number]

const REQUIRED_FOR_MARGIN = SEASON_FIGURES.filter(figure => figure !== 'other_eur_ha')
const MAX_YIELD_T_HA = 200
const MAX_EURO = 100_000

export type SeasonValues = { year: number, crop: string } & Record<SeasonFigure, number | null>
export type FieldSeasonRow = SeasonValues & { id: number, fieldId: number }

/** Reads a season off a form or JSON body. An empty figure is one nobody has entered, not a zero. */
export function readSeason(get: (key: string) => unknown, now = new Date()): SeasonValues | null {
  const text = (key: string) => String(get(key) ?? '').trim()
  const year = Number(text('year'))
  const crop = text('crop').replace(/\s+/g, ' ')
  // Autumn sowings belong to next year's harvest.
  if (!Number.isInteger(year) || year < 1950 || year > now.getUTCFullYear() + 1 || !crop || crop.length > 80)
    return null
  const figures = {} as Record<SeasonFigure, number | null>
  for (const figure of SEASON_FIGURES) {
    const raw = text(figure)
    const value = raw === '' ? null : Number(raw)
    if (value !== null && !(value >= 0 && value <= (figure === 'yield_t_ha' ? MAX_YIELD_T_HA : MAX_EURO)))
      return null
    figures[figure] = value
  }
  return { year, crop, ...figures }
}

export interface SeasonMargin {
  incomeEurHa: number | null
  costsEurHa: number | null
  marginEurHa: number | null
  /** The figures a margin still needs. While there are any, none is given. */
  missing: SeasonFigure[]
}

/** Income less the costs entered, per hectare. A margin with a cost left out would look better than the season was. */
export function seasonMargin(season: Record<SeasonFigure, number | null>): SeasonMargin {
  const missing: SeasonFigure[] = REQUIRED_FOR_MARGIN.filter(figure => season[figure] === null)
  const incomeEurHa = season.yield_t_ha === null || season.price_eur_t === null ? null : season.yield_t_ha * season.price_eur_t
  const costsEurHa = SEASON_COSTS.some(cost => missing.includes(cost)) ? null : SEASON_COSTS.reduce((sum, cost) => sum + (season[cost] ?? 0), 0)
  return { incomeEurHa, costsEurHa, marginEurHa: incomeEurHa === null || costsEurHa === null ? null : incomeEurHa - costsEurHa, missing }
}

/** A holding's seasons, newest first. `fieldIds` null means every field, an empty list none. */
export async function seasonsFor(farmId: number, fieldIds: number[] | null): Promise<FieldSeasonRow[]> {
  if (fieldIds?.length === 0)
    return []
  let query = db.selectFrom('field_seasons').selectAll().where('farm_id', '=', farmId)
  if (fieldIds)
    query = query.where('field_id', 'in', fieldIds)
  const rows = await query.orderBy('year', 'desc').orderBy('field_id', 'asc').orderBy('id', 'asc').execute() as Record<string, unknown>[]
  return rows.map((row) => {
    const figures = Object.fromEntries(SEASON_FIGURES.map(figure => [figure, row[figure] == null ? null : Number(row[figure])])) as Record<SeasonFigure, number | null>
    return { id: Number(row.id), fieldId: Number(row.field_id), year: Number(row.year), crop: String(row.crop), ...figures }
  })
}

const mayEdit = (fieldId: number, fieldIds: number[] | null) => fieldIds === null || fieldIds.includes(fieldId)

/**
 * Adds a season to a field, or changes the one numbered `seasonId`. `fieldIds`
 * are the fields the person may edit on this holding, null for all of them.
 */
export async function saveSeason(
  farmId: number,
  fieldIds: number[] | null,
  target: { seasonId: number } | { fieldId: number },
  values: SeasonValues,
): Promise<'saved' | 'exists' | 'notfound'> {
  return inTransaction(async (trx) => {
    const current = 'seasonId' in target
      ? await trx.selectFrom('field_seasons').select(['id', 'field_id']).where('id', '=', target.seasonId).where('farm_id', '=', farmId).executeTakeFirst()
      : null
    if ('seasonId' in target && !current)
      return 'notfound'
    const fieldId = current ? Number(current.field_id) : (target as { fieldId: number }).fieldId
    const field = await trx.selectFrom('fields').select(['id']).where('id', '=', fieldId).where('farm_id', '=', farmId).where('deleted_at', 'is', null).executeTakeFirst()
    if (!field || !mayEdit(fieldId, fieldIds))
      return 'notfound'
    // The index tells "Wheat" from "wheat"; a farmer does not.
    const sameYear = await trx.selectFrom('field_seasons').select(['id', 'crop']).where('field_id', '=', fieldId).where('year', '=', values.year).execute()
    if (sameYear.some(row => Number(row.id) !== Number(current?.id ?? 0) && String(row.crop).toLowerCase() === values.crop.toLowerCase()))
      return 'exists'
    if (current)
      await trx.updateTable('field_seasons').set({ ...values, updated_at: new Date().toISOString() }).where('id', '=', Number(current.id)).execute()
    else
      await trx.insertInto('field_seasons').values({ farm_id: farmId, field_id: fieldId, ...values }).execute()
    return 'saved'
  }, sqliteWriteOptions())
}

export async function deleteSeason(farmId: number, fieldIds: number[] | null, seasonId: number): Promise<boolean> {
  const row = await db.selectFrom('field_seasons').select(['field_id']).where('id', '=', seasonId).where('farm_id', '=', farmId).executeTakeFirst()
  if (!row || !mayEdit(Number(row.field_id), fieldIds))
    return false
  await db.deleteFrom('field_seasons').where('id', '=', seasonId).where('farm_id', '=', farmId).execute()
  return true
}
