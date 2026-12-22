import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/** An immutable record of a physical application, independent of later map edits. One without a map comes from a recorded waiting period alone. */
export default defineModel({
  name: 'ConfirmedApplication',
  table: 'confirmed_applications',
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },
  indexes: [
    { name: 'application_map_unique', columns: ['treatment_map_id'], unique: true },
    { name: 'application_history', columns: ['farm_id', 'applied_at', 'id'] },
  ],
  belongsTo: ['Farm', 'Field', 'TreatmentMap'],
  attributes: {
    lockout_id: { required: true, unique: true, validation: { rule: schema.string().required() } },
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    field_id: { required: true, validation: { rule: schema.number().required() } },
    // A spray made without a surveyed map has none.
    treatment_map_id: { required: false, validation: { rule: schema.number() } },
    applied_at: { required: true, validation: { rule: schema.string().required() } },
    recorded_at: { required: true, validation: { rule: schema.string().required() } },
    operator_id: { required: true, validation: { rule: schema.number().required() } },
    evidence: { required: true, validation: { rule: schema.string().required() } },
  },
})
