import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** A piece of news on a farm's public page, which its followers get in their feed. */
export default defineModel({
  name: 'FarmPost',
  table: 'farm_posts',
  indexes: [
    { name: 'profile_index', columns: ['farm_profile_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['FarmProfile'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    author_user_id: { required: false, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    kind: { required: true, order: 2, fillable: true, default: 'news', validation: { rule: schema.enum(['news', 'harvest', 'offer', 'event']) } },
    title: { required: true, order: 3, fillable: true, validation: { rule: schema.string().min(2).max(160) } },
    body: { required: true, order: 4, fillable: true, type: 'text', validation: { rule: schema.string().min(4).max(3000) } },
    /** The day of an event, or the last day an offer holds. */
    happens_on: { required: false, order: 5, fillable: true, validation: { rule: schema.string().max(10) } },
    farm_photo_id: { required: false, order: 6, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    hidden_at: { required: false, order: 7, fillable: true, validation: { rule: schema.string().max(64) } },
    /** When an event begins and ends, `14:00`; empty for the whole day. */
    starts_at: { required: false, order: 8, fillable: true, validation: { rule: schema.string().max(5) } },
    ends_at: { required: false, order: 9, fillable: true, validation: { rule: schema.string().max(5) } },
  },
})
