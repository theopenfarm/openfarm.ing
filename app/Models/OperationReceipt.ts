import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** The claim, mutation and replay body commit together on the app connection. */
export default defineModel({
  name: 'OperationReceipt',
  table: 'operation_receipts',
  primaryKey: 'id',
  autoIncrement: true,
  attributes: {
    operation_key: { required: true, unique: true, validation: { rule: schema.string().required() } },
    payload_hash: { required: true, validation: { rule: schema.string().required() } },
    expires_at: { required: true, validation: { rule: schema.string().required() } },
    response: { required: false, validation: { rule: schema.string() } },
    // Whose receipt it is, so deleting the account or holding deletes it too.
    owner_user_id: { required: false, validation: { rule: schema.number() } },
    owner_farm_id: { required: false, validation: { rule: schema.number() } },
  },
})
