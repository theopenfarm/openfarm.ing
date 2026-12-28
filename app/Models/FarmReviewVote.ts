import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/** Somebody who found a review helpful, once per person. Everybody sees how many did, nobody sees who. */
export default defineModel({
  name: 'FarmReviewVote',
  table: 'farm_review_votes',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'review_user_unique', columns: ['farm_review_id', 'user_id'], unique: true },
    { name: 'user_id_index', columns: ['user_id'] },
  ],
  ownership: { field: 'user_id', resolve: ownedUserIds },
  traits: { useTimestamps: true },
  belongsTo: ['FarmReview', 'User'],
  attributes: {
    farm_review_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
  },
})
