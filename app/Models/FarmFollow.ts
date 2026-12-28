import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/** Somebody who follows a farm, and so hears about its posts. The farm sees how many, never who. */
export default defineModel({
  name: 'FarmFollow',
  table: 'farm_follows',
  indexes: [
    { name: 'profile_user_unique', columns: ['farm_profile_id', 'user_id'], unique: true },
    { name: 'user_id_index', columns: ['user_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'user_id', resolve: ownedUserIds },
  traits: { useTimestamps: true },
  belongsTo: ['FarmProfile', 'User'],
  attributes: {
    farm_profile_id: { required: true, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, fillable: true, validation: { rule: schema.number().integer().min(1) } },
  },
})
