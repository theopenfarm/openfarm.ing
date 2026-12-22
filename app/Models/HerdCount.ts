import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * One count of a mob: how many there were, against how many there should have
 * been at that moment. Rows are only ever added, so the history shows when
 * animals went missing and when they were found again.
 */
export default defineModel({
  name: 'HerdCount',
  table: 'herd_counts',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },
  traits: { useTimestamps: true },
  belongsTo: ['Farm', 'Herd'],
  indexes: [
    { name: 'herd_id_desc_idx', columns: ['herd_id', 'id'] },
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  attributes: {
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    herd_id: { required: true, validation: { rule: schema.number().required() } },
    counted_at: { required: true, validation: { rule: schema.string().max(40) } },
    head: { required: true, validation: { rule: schema.number().min(0) } },
    expected: { required: true, validation: { rule: schema.number().min(0) } },
    /** `size` is the holding saying how many the mob has, `count` a person counting it, `drive` the count that ended a drive. */
    source: { required: true, validation: { rule: schema.enum(['size', 'count', 'drive']) } },
  },
})
