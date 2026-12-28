import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * An administrator asked somebody to become one too. It holds no secret: only
 * an account that has confirmed this very address can accept it.
 */
export default defineModel({
  name: 'StaffInvitation',
  table: 'staff_invitations',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'email_index', columns: ['email'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  attributes: {
    email: { required: true, order: 0, fillable: true, validation: { rule: schema.string().email().max(254) } },
    invited_by: { required: false, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    expires_at: { required: true, order: 2, fillable: true, validation: { rule: schema.string().max(64) } },
    accepted_at: { required: false, order: 3, fillable: true, validation: { rule: schema.string().max(64) } },
    accepted_by: { required: false, order: 4, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    /** An administrator took it back. */
    withdrawn_at: { required: false, order: 5, fillable: true, validation: { rule: schema.string().max(64) } },
  },
})
