import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * What an account chose about its mail: the language, and whether the weekly
 * digest comes. One row per account, made at sign-up or at the first choice;
 * an account without one is written to in English and gets the digest.
 *
 * Read and written through `app/Support/account-preferences.ts` by the account
 * page and the digest's unsubscribe link, so it has no REST routes.
 */
export default defineModel({
  name: 'AccountPreference',
  table: 'account_preferences',
  primaryKey: 'id',
  autoIncrement: true,

  ownership: false,

  traits: {
    gdpr: { subject: 'user_id', erasure: 'delete', basis: 'contract', purpose: 'The language and choice of mail the account holder set' },
    useTimestamps: true,
  },

  attributes: {
    userId: {
      required: true,
      unique: true,
      fillable: true,
      validation: {
        rule: schema.number(),
      },
    },
    locale: {
      required: true,
      fillable: true,
      validation: {
        rule: schema.enum(['en', 'de', 'nl']),
      },
    },
    weeklyDigest: {
      required: true,
      default: true,
      fillable: true,
      validation: {
        rule: schema.boolean(),
      },
    },
  },

  dashboard: { enabled: false },
} as const)
