import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/**
 * A subscriber's recurring adoption of an orchard tree. Links the adopter
 * (`user_id`), the farmer's offering (`tree_offering_id`), and Stacks' native
 * `subscriptions` record (`subscription_id` / `provider_subscription_id`).
 */
export default defineModel({
  name: 'TreeAdoption',
  table: 'tree_adoptions',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'offering_status_index', columns: ['tree_offering_id', 'status'] },
    { name: 'farm_status_index', columns: ['farm_id', 'status'] },
    { name: 'user_status_index', columns: ['user_id', 'status'] },
    { name: 'provider_sub_index', columns: ['provider_subscription_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'user_id', resolve: ownedUserIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['TreeOffering', 'Farm', 'User'],
  hasMany: ['TreeShipment'],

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

    user_id: {
      required: true,
      order: 2,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    /** Foreign reference to Stacks' built-in `subscriptions.id`. */
    subscription_id: {
      required: false,
      order: 3,
      fillable: true,
      validation: { rule: schema.number().integer().min(1) },
    },

    /** Provider subscription ID (`sub_...` on Stripe or `local_sub_...` locally). */
    provider_subscription_id: {
      required: false,
      order: 4,
      fillable: true,
      validation: { rule: schema.string().max(128) },
    },

    /** Stripe Checkout Session ID (`cs_...`) when started via hosted checkout. */
    provider_checkout_session_id: {
      required: false,
      order: 5,
      fillable: true,
      validation: { rule: schema.string().max(128) },
    },

    /** Billing mode: `stripe` (live/test Stripe Checkout) or `local` (Stacks local ledger). */
    billing_mode: {
      required: true,
      order: 6,
      fillable: true,
      default: 'local',
      validation: { rule: schema.enum(['stripe', 'local']) },
    },

    status: {
      required: true,
      order: 7,
      fillable: true,
      default: 'pending',
      validation: { rule: schema.enum(['pending', 'active', 'past_due', 'canceling', 'canceled']) },
    },

    /** Optional personal name the adopter gave their tree. */
    tree_nickname: {
      required: false,
      order: 8,
      fillable: true,
      validation: { rule: schema.string().max(80) },
    },

    /** Optional gift dedication or personal note on the tree profile. */
    dedication: {
      required: false,
      order: 9,
      fillable: true,
      validation: { rule: schema.string().max(240) },
    },

    quantity: {
      required: true,
      order: 10,
      fillable: true,
      default: 1,
      validation: { rule: schema.number().integer().min(1).max(20) },
    },

    unit_price_cents: {
      required: true,
      order: 11,
      fillable: true,
      validation: { rule: schema.number().integer().min(500).max(10_000_000) },
    },

    currency: {
      required: true,
      order: 12,
      fillable: true,
      default: 'eur',
      validation: { rule: schema.enum(['eur', 'usd', 'gbp']) },
    },

    billing_interval: {
      required: true,
      order: 13,
      fillable: true,
      default: 'year',
      validation: { rule: schema.enum(['year', 'month']) },
    },

    shipments_per_year: {
      required: true,
      order: 14,
      fillable: true,
      default: 2,
      validation: { rule: schema.number().integer().min(1).max(12) },
    },

    shipping_name: {
      required: false,
      order: 15,
      fillable: true,
      personal: true,
      validation: { rule: schema.string().max(120) },
    },

    shipping_address: {
      required: false,
      order: 16,
      fillable: true,
      personal: true,
      type: 'text',
      validation: { rule: schema.string().max(500) },
    },

    current_period_end: {
      required: false,
      order: 17,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    cancel_at_period_end: {
      required: true,
      order: 18,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },

    started_at: {
      required: false,
      order: 19,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },

    canceled_at: {
      required: false,
      order: 20,
      fillable: true,
      validation: { rule: schema.string().max(64) },
    },
  },
})
