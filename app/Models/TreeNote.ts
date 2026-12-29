import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/** An account's own note or a deliberately shared comment on a listed tree. */
export default defineModel({
  name: 'TreeNote',
  table: 'tree_notes',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'offering_visibility_index', columns: ['tree_offering_id', 'visibility', 'id'] },
    { name: 'user_index', columns: ['user_id', 'tree_offering_id'] },
  ],
  ownership: { field: 'user_id', resolve: ownedUserIds },
  traits: { useTimestamps: true },
  belongsTo: ['TreeOffering', 'User'],
  attributes: {
    tree_offering_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    visibility: { required: true, order: 2, default: 'private', fillable: true, validation: { rule: schema.enum(['private', 'public']) } },
    body: { required: true, order: 3, fillable: true, type: 'text', validation: { rule: schema.string().min(1).max(1000) } },
  },
})
