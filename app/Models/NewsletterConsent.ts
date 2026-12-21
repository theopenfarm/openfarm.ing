import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * The record of a confirmed waitlist and newsletter signup: one row each time
 * someone follows the link in the confirmation email and presses confirm.
 *
 * Under GDPR Art. 7(1) the sender has to be able to show that a person
 * consented, and German practice expects a confirmed (double) opt-in, so the
 * row says when the confirmation was asked for and when it was given, from
 * which form and in which language. It keeps no IP address: the token in the
 * link, sent only to that mailbox, is what shows the mailbox's owner agreed.
 *
 * Written only by the confirmation action, so it has no REST routes and no
 * per-caller owner.
 */
export default defineModel({
  name: 'NewsletterConsent',
  table: 'newsletter_consents',
  // An access request reads a person's consents by address.
  indexes: [
    { name: 'email_index', columns: ['email'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,

  ownership: false,

  traits: {
    gdpr: { subject: { email: 'email' }, erasure: 'keep', basis: 'legal_obligation', purpose: 'Showing that a newsletter subscriber confirmed their consent (GDPR Art. 7(1))' },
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
    source: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.string().max(80),
      },
    },
    locale: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.enum(['en', 'de', 'nl']),
      },
    },
    requestedAt: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.timestamp(),
      },
    },
    confirmedAt: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.timestamp(),
      },
    },
  },

  dashboard: { enabled: false },
} as const)
