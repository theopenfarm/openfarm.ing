import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/**
 * Something a visitor asked a farm on its page. Only the two of them see it
 * until the farm answers; then question and answer are on the page for all.
 */
export default defineModel({
  name: 'FarmQuestion',
  table: 'farm_questions',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'profile_index', columns: ['farm_profile_id'] },
    { name: 'user_id_index', columns: ['user_id'] },
  ],
  ownership: { field: 'user_id', resolve: ownedUserIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['FarmProfile', 'User'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    body: { required: true, order: 2, fillable: true, type: 'text', validation: { rule: schema.string().min(8).max(500) } },
    answer: { required: false, order: 3, fillable: true, type: 'text', validation: { rule: schema.string().max(2000) } },
    answered_at: { required: false, order: 4, fillable: true, validation: { rule: schema.string().max(64) } },
    /** The farm put it aside without an answer. */
    dismissed_at: { required: false, order: 5, fillable: true, validation: { rule: schema.string().max(64) } },
    /** Staff took it down. */
    hidden_at: { required: false, order: 6, fillable: true, validation: { rule: schema.string().max(64) } },
  },
})
