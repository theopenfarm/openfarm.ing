import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** The claim, mutation and replay body commit together on the app connection. */
export default defineModel({
  name: 'OperationReceipt',
  table: 'operation_receipts',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this). Deletion
  // finds an account's or holding's receipts by these.
  indexes: [
    { name: 'owner_user_id_index', columns: ['owner_user_id'] },
    { name: 'owner_farm_id_index', columns: ['owner_farm_id'] },
    // The retention sweep deletes by expiry.
    { name: 'expires_at_index', columns: ['expires_at'] },
  ],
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
