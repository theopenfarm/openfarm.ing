import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * Something a farm sells, on its public page: what it is, what it costs, when
 * it is in season and whether there is any right now. Customers can review it
 * on its own (`FarmReview.farm_product_id`). `app/Support/farms/products.ts`
 * holds the rules.
 */
export default defineModel({
  name: 'FarmProduct',
  table: 'farm_products',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'profile_index', columns: ['farm_profile_id'] },
  ],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['FarmProfile'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    name: { required: true, order: 1, fillable: true, validation: { rule: schema.string().min(2).max(80) } },
    /** One of `PRODUCT_CATEGORIES`. */
    category: { required: true, order: 2, fillable: true, default: 'other', validation: { rule: schema.string().max(24) } },
    description: { required: false, order: 3, fillable: true, type: 'text', validation: { rule: schema.string().max(600) } },
    /** In euro cents. Empty when the farm would rather not say. */
    price_cents: { required: false, order: 4, fillable: true, validation: { rule: schema.number().integer().min(1).max(10_000_000) } },
    /** What the price is for, in the farm's words: "10 eggs", "kg". */
    unit: { required: false, order: 5, fillable: true, validation: { rule: schema.string().max(40) } },
    /** Comma-separated months, 1 to 12, in which there is any. Empty for all year. */
    season: { required: false, order: 6, fillable: true, validation: { rule: schema.string().max(40) } },
    availability: { required: true, order: 7, fillable: true, default: 'available', validation: { rule: schema.enum(['available', 'soon', 'out']) } },
    farm_photo_id: { required: false, order: 8, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    hidden_at: { required: false, order: 9, fillable: true, validation: { rule: schema.string().max(64) } },
    /** Taken off the page by the farm. Kept while it has reviews, so removing a product does not remove what people said about it. */
    removed_at: { required: false, order: 10, fillable: true, validation: { rule: schema.string().max(64) } },
  },
})
