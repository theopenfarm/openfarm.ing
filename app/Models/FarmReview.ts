import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/**
 * What a visitor or customer says about a farm or one of its products, one per
 * person and thing, with the farm's answer. Only a farm somebody runs can be reviewed, so there is
 * always somebody who can answer.
 */
export default defineModel({
  name: 'FarmReview',
  table: 'farm_reviews',
  indexes: [
    { name: 'profile_product_user_unique', columns: ['farm_profile_id', 'farm_product_id', 'user_id'], unique: true },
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
  hasMany: ['FarmReviewVote'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    rating: { required: true, order: 2, fillable: true, validation: { rule: schema.number().integer().min(1).max(5) } },
    body: { required: true, order: 3, fillable: true, type: 'text', validation: { rule: schema.string().min(10).max(2000) } },
    reply: { required: false, order: 4, fillable: true, type: 'text', validation: { rule: schema.string().max(2000) } },
    replied_at: { required: false, order: 5, fillable: true, validation: { rule: schema.string().max(64) } },
    hidden_at: { required: false, order: 6, fillable: true, validation: { rule: schema.string().max(64) } },
    /** The `FarmProduct` it is about, or 0 for the farm itself: SQLite would let a person write any number of reviews with an empty one. */
    farm_product_id: { required: true, order: 7, fillable: true, default: 0, validation: { rule: schema.number().integer().min(0) } },
  },
})
