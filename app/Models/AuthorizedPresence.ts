import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * Authorized staff fobs, farm vehicles, Livestock Guardian Dogs, and
 * time-bounded delivery/contractor passes that prevent 03:00 false alarms.
 */
export default defineModel({
  name: 'AuthorizedPresence',
  table: 'authorized_presences',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'lookup_index', columns: ['farm_id', 'identifier', 'revoked_at'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
    useApi: {
      uri: 'authorized-presences',
      routes: ['index', 'show'],
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm'],

  attributes: {
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
    },

    label: {
      required: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.string().min(2).max(160) },
    },

    kind: {
      required: true,
      order: 2,
      fillable: true,
      validation: {
        rule: schema.enum(['staff_fob', 'farm_vehicle', 'guardian_dog', 'delivery_pass', 'contractor_pass']),
      },
    },

    /** BLE/UWB beacon ID, hashed plate, or collar token. */
    identifier: {
      required: true,
      order: 3,
      fillable: true,
      validation: { rule: schema.string().min(2).max(120) },
    },

    gate_scope: {
      required: false,
      order: 4,
      fillable: true,
      default: 'All gates',
      validation: { rule: schema.string().max(120) },
    },

    valid_from: {
      required: false,
      order: 5,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    valid_until: {
      required: false,
      order: 6,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    revoked_at: {
      required: false,
      order: 7,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },
  },
})
