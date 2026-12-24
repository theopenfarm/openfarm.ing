import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * A seasonal field journal update posted by the farmer for an adoptable tree:
 * blossom, fruit set, drone canopy health check, pruning, ripening, or harvest.
 */
export default defineModel({
  name: 'TreeUpdate',
  table: 'tree_updates',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'offering_recorded_index', columns: ['tree_offering_id', 'recorded_at'] },
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['TreeOffering', 'Farm'],

  attributes: {
    tree_offering_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    farm_id: {
      required: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    author_user_id: {
      required: false,
      order: 2,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    stage: {
      required: true,
      order: 3,
      fillable: true,
      default: 'growing',
      validation: {
        rule: schema.enum(['dormant', 'blossom', 'fruit_set', 'growing', 'ripening', 'harvest', 'pruning', 'drone_scan']),
      },
    },

    title: {
      required: true,
      order: 4,
      fillable: true,
      validation: { rule: schema.string().min(2).max(160) },
    },

    body: {
      required: true,
      order: 5,
      fillable: true,
      type: 'text',
      validation: { rule: schema.string().min(4).max(3000) },
    },

    canopy_health_pct: {
      required: false,
      order: 6,
      fillable: true,
      validation: { rule: schema.number().integer().min(0).max(100) },
    },

    rainfall_mm: {
      required: false,
      order: 7,
      fillable: true,
      type: 'float',
      validation: { rule: schema.number().min(0).max(500) },
    },

    recorded_at: {
      required: true,
      order: 8,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },
  },
})
