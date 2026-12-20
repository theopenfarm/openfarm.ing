import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * Addresses mail must not go to: hard bounces, complaints and unsubscribes.
 *
 * `@stacksjs/email` checks this table before every send and writes to it from
 * the bounce and unsubscribe handlers. Without the table it warns once and
 * mails everyone, so a farmer who unsubscribed kept getting mail.
 *
 * Published from the framework default without its REST routes: this app has
 * no operator console, and the default `read: ['auth']` would let any signed-in
 * farmer list every suppressed address.
 */
export default defineModel({
  name: 'EmailSuppression',
  table: 'email_suppressions',
  primaryKey: 'id',
  autoIncrement: true,

  indexes: [
    {
      name: 'email_suppressions_email_type_unique',
      columns: ['email', 'type'],
      unique: true,
    },
  ],

  // Rows are written by the mail system, not on behalf of a caller, so no row
  // has a per-caller owner to scope by.
  ownership: false,

  traits: {
    gdpr: { subject: { email: 'email' }, erasure: 'keep', basis: 'legal_obligation', purpose: 'Honouring bounces, complaints and unsubscribes, which needs the address it suppresses' },
    useTimestamps: true,
  },

  attributes: {
    email: {
      personal: true,
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().email().required().max(320),
      },
    },
    type: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.enum(['bounce', 'complaint', 'unsubscribe', 'manual']),
      },
    },
    reason: {
      required: false,
      fillable: true,
      validation: {
        rule: schema.string().max(2000),
      },
    },
  },

  dashboard: { enabled: false },
} as const)
