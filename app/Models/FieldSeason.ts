import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/** Euro per hectare, or tonnes per hectare for the yield. Null means nobody has entered it, which is not zero. */
const figure = (max: number) => ({ required: false, fillable: true, type: 'float' as const, validation: { rule: schema.number().min(0).max(max) } })

/**
 * One crop on one field in one harvest year: what grew, what it yielded and
 * what it cost. A field can carry two in a year, a catch crop after barley.
 */
export default defineModel({
  name: 'FieldSeason',
  table: 'field_seasons',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },
  traits: { useTimestamps: true },
  indexes: [
    { name: 'field_year_crop_unique', columns: ['field_id', 'year', 'crop'], unique: true },
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  belongsTo: ['Farm', 'Field'],
  attributes: {
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    field_id: { required: true, validation: { rule: schema.number().required() } },
    year: { required: true, fillable: true, validation: { rule: schema.number().min(1950).max(2100) } },
    crop: { required: true, fillable: true, validation: { rule: schema.string().max(80) } },
    yield_t_ha: figure(200),
    price_eur_t: figure(100_000),
    seed_eur_ha: figure(100_000),
    fertiliser_eur_ha: figure(100_000),
    protection_eur_ha: figure(100_000),
    machinery_eur_ha: figure(100_000),
    other_eur_ha: figure(100_000),
  },
})
