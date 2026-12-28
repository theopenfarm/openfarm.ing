import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/**
 * What a visitor or customer says about a farm, one per person and farm, with
 * the farm's answer. Only a farm somebody runs can be reviewed, so there is
 * always somebody who can answer.
 */
export default defineModel({
  name: 'FarmReview',
  table: 'farm_reviews',
  indexes: [
    { name: 'profile_user_unique', columns: ['farm_profile_id', 'user_id'], unique: true },
    { name: 'user_id_index', columns: ['user_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'user_id', resolve: ownedUserIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['FarmProfile', 'User'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    rating: { required: true, order: 2, fillable: true, validation: { rule: schema.number().integer().min(1).max(5) } },
    body: { required: true, order: 3, fillable: true, type: 'text', validation: { rule: schema.string().min(10).max(2000) } },
    reply: { required: false, order: 4, fillable: true, type: 'text', validation: { rule: schema.string().max(2000) } },
    replied_at: { required: false, order: 5, fillable: true, validation: { rule: schema.string().max(64) } },
    hidden_at: { required: false, order: 6, fillable: true, validation: { rule: schema.string().max(64) } },
  },
})
