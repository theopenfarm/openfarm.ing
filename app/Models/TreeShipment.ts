import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * One physical harvest shipment (box of oranges, cold-pressed olive oil, etc.)
 * scheduled and dispatched under a `TreeAdoption` subscription.
 */
export default defineModel({
  name: 'TreeShipment',
  table: 'tree_shipments',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'adoption_status_index', columns: ['tree_adoption_id', 'status'] },
    { name: 'farm_status_index', columns: ['farm_id', 'status'] },
    { name: 'offering_id_index', columns: ['tree_offering_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['TreeAdoption', 'TreeOffering', 'Farm'],

  attributes: {
    tree_adoption_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    tree_offering_id: {
      required: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    farm_id: {
      required: true,
      order: 2,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    season_label: {
      required: true,
      order: 3,
      fillable: true,
      validation: { rule: schema.string().min(2).max(120) },
    },

    status: {
      required: true,
      order: 4,
      fillable: true,
      default: 'scheduled',
      validation: { rule: schema.enum(['scheduled', 'harvested', 'packed', 'shipped', 'delivered']) },
    },

    scheduled_for: {
      required: false,
      order: 5,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    harvested_at: {
      required: false,
      order: 6,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    shipped_at: {
      required: false,
      order: 7,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    delivered_at: {
      required: false,
      order: 8,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    weight_kg: {
      required: false,
      order: 9,
      fillable: true,
      type: 'float',
      validation: { rule: schema.number().min(0.1).max(500) },
    },

    carrier: {
      required: false,
      order: 10,
      fillable: true,
      validation: { rule: schema.string().max(80) },
    },

    tracking_code: {
      required: false,
      order: 11,
      fillable: true,
      validation: { rule: schema.string().max(120) },
    },

    notes: {
      required: false,
      order: 12,
      fillable: true,
      type: 'text',
      validation: { rule: schema.string().max(1000) },
    },
  },
})
