import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * An adoptable orchard tree (orange, olive, lemon, almond, apple, etc.)
 * offered by a farm holding as a recurring harvest subscription.
 */
export default defineModel({
  name: 'TreeOffering',
  table: 'tree_offerings',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'farm_status_index', columns: ['farm_id', 'status'] },
    { name: 'species_status_index', columns: ['species', 'status'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
    useSoftDeletes: true,
  },

  belongsTo: ['Farm', 'Field'],
  hasMany: ['TreeAdoption', 'TreeUpdate', 'TreeShipment'],

  attributes: {
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    field_id: {
      required: false,
      order: 1,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    slug: {
      required: true,
      unique: true,
      order: 2,
      fillable: true,
      validation: { rule: schema.string().min(2).max(120) },
    },

    name: {
      required: true,
      order: 3,
      fillable: true,
      validation: { rule: schema.string().min(2).max(160) },
    },

    species: {
      required: true,
      order: 4,
      fillable: true,
      validation: {
        rule: schema.enum(['orange', 'olive', 'lemon', 'almond', 'apple', 'cherry', 'fig', 'walnut', 'avocado', 'peach']),
      },
    },

    variety: {
      required: false,
      order: 5,
      fillable: true,
      validation: { rule: schema.string().max(120) },
    },

    tree_code: {
      required: false,
      order: 6,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    region: {
      required: false,
      order: 7,
      fillable: true,
      validation: { rule: schema.string().max(120) },
    },

    story: {
      required: false,
      order: 8,
      fillable: true,
      type: 'text',
      validation: { rule: schema.string().max(4000) },
    },

    planted_year: {
      required: false,
      order: 9,
      fillable: true,
      validation: { rule: schema.number().integer().min(1800).max(2100) },
    },

    latitude: {
      required: false,
      order: 10,
      fillable: true,
      type: 'float',
      validation: { rule: schema.number().min(-90).max(90) },
    },

    longitude: {
      required: false,
      order: 11,
      fillable: true,
      type: 'float',
      validation: { rule: schema.number().min(-180).max(180) },
    },

    /** Subscription price in integer minor units (e.g. 8900 = EUR 89.00). */
    annual_price_cents: {
      required: true,
      order: 12,
      fillable: true,
      validation: { rule: schema.number().integer().min(500).max(10_000_000) },
    },

    currency: {
      required: true,
      order: 13,
      fillable: true,
      default: 'eur',
      validation: { rule: schema.enum(['eur', 'usd', 'gbp']) },
    },

    billing_interval: {
      required: true,
      order: 14,
      fillable: true,
      default: 'year',
      validation: { rule: schema.enum(['year', 'month']) },
    },

    /** Number of harvest boxes shipped per year to each subscriber. */
    shipments_per_year: {
      required: true,
      order: 15,
      fillable: true,
      default: 2,
      validation: { rule: schema.number().integer().min(1).max(12) },
    },

    /** Comma-separated harvest months (e.g. "Nov, Feb"). */
    harvest_months: {
      required: true,
      order: 16,
      fillable: true,
      validation: { rule: schema.string().min(2).max(120) },
    },

    box_weight_kg: {
      required: false,
      order: 17,
      fillable: true,
      type: 'float',
      validation: { rule: schema.number().min(0.1).max(200) },
    },

    box_contents: {
      required: true,
      order: 18,
      fillable: true,
      validation: { rule: schema.string().min(4).max(320) },
    },

    /** How many concurrent adoptions/shares this tree supports (1 = exclusive tree). */
    capacity: {
      required: true,
      order: 19,
      fillable: true,
      default: 1,
      validation: { rule: schema.number().integer().min(1).max(500) },
    },

    status: {
      required: true,
      order: 20,
      fillable: true,
      default: 'active',
      validation: { rule: schema.enum(['active', 'paused', 'archived']) },
    },

    /** Link to the native Stacks `payment_products` row. */
    payment_product_id: {
      required: false,
      order: 21,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    /** Stripe Product ID (`prod_...`) created via `@stacksjs/payments`. */
    provider_product_id: {
      required: false,
      order: 22,
      fillable: true,
      validation: { rule: schema.string().max(128) },
    },

    /** Stripe Price ID (`price_...`) used for recurring Checkout sessions. */
    provider_price_id: {
      required: false,
      order: 23,
      fillable: true,
      validation: { rule: schema.string().max(128) },
    },
  },
})
