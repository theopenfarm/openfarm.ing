import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * How often a farm's page was looked at on one day, and what people did there.
 * Only sums: nothing here says who it was, or that two visits were one person.
 */
export default defineModel({
  name: 'FarmPageDay',
  table: 'farm_page_days',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'profile_day_unique', columns: ['farm_profile_id', 'day'], unique: true },
  ],
  traits: { useTimestamps: true },
  belongsTo: ['FarmProfile'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    /** The calendar day where the farms are, `2026-12-28`. */
    day: { required: true, order: 1, fillable: true, validation: { rule: schema.string().max(10) } },
    views: { required: true, order: 2, fillable: true, default: 0, validation: { rule: schema.number().integer().min(0) } },
    directions: { required: true, order: 3, fillable: true, default: 0, validation: { rule: schema.number().integer().min(0) } },
    /** The phone number or the email address. */
    contacts: { required: true, order: 4, fillable: true, default: 0, validation: { rule: schema.number().integer().min(0) } },
    /** The farm's website or its pages elsewhere. */
    links: { required: true, order: 5, fillable: true, default: 0, validation: { rule: schema.number().integer().min(0) } },
  },
})
