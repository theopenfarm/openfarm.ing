import type { FieldForecast } from './field-forecast'
import Field from '../../Models/Field'
import { fieldsFor } from '../dashboard'
import { holdingId } from '../farmer-ownership'
import { coordinates } from '../detection-workflow'
import { fieldForecast } from './field-forecast'

export interface FieldOutlook {
  fields: { id: number, name: string }[]
  selected: { id: number, name: string } | null
  state: 'no_fields' | 'no_position' | 'unavailable' | 'ready'
  forecast: FieldForecast | null
}

/**
 * The weather page of a holding: the fields the viewer may see, and the
 * forecast for the one asked for. A field outside `allowedFieldIds` is not in
 * the list, so asking for it by number shows the first of theirs instead.
 */
export async function fieldOutlook(
  farmId: number,
  allowedFieldIds: number[] | null,
  requestedField: unknown,
  options: { timeZone: string, now?: Date, fetchImpl?: typeof fetch },
): Promise<FieldOutlook> {
  const fields = (await fieldsFor(farmId, allowedFieldIds))
    .filter(field => field.status !== 'archived')
    .map(field => ({ id: field.id, name: field.name }))
  const requested = holdingId(requestedField)
  const selected = fields.find(field => field.id === requested) ?? fields[0] ?? null
  if (!selected)
    return { fields, selected, state: 'no_fields', forecast: null }
  const row = await Field.where('id', selected.id).where('farm_id', farmId).first()
  const position = coordinates(row?.latitude, row?.longitude)
  if (!position || (position[0] === 0 && position[1] === 0))
    return { fields, selected, state: 'no_position', forecast: null }
  const forecast = await fieldForecast(position[1], position[0], options)
  return { fields, selected, state: forecast ? 'ready' : 'unavailable', forecast }
}
