import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * A notice that something on a farm's page is wrong, unlawful or not wanted
 * there, for staff to settle. Anybody can send one, signed in or not, as the
 * EU's Digital Services Act (Art. 16) asks.
 */
export default defineModel({
  name: 'FarmReport',
  table: 'farm_reports',
  indexes: [
    { name: 'status_index', columns: ['status'] },
    { name: 'profile_index', columns: ['farm_profile_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['FarmProfile'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    subject: { required: true, order: 1, fillable: true, default: 'profile', validation: { rule: schema.enum(['profile', 'photo', 'post', 'review', 'product', 'question']) } },
    /** The photo, post, review, product or question it is about; empty for the page itself. */
    subject_id: { required: false, order: 2, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    reason: { required: true, order: 3, fillable: true, validation: { rule: schema.enum(['wrong', 'closed', 'impersonation', 'offensive', 'spam', 'privacy', 'removal']) } },
    details: { required: false, order: 4, fillable: true, type: 'text', validation: { rule: schema.string().max(1000) } },
    reporter_user_id: { required: false, order: 5, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    /** Where to answer somebody without an account. */
    reporter_email: { required: false, order: 6, fillable: true, validation: { rule: schema.string().max(254) } },
    /** The language the report was written on the site in, to answer in. */
    reporter_locale: { required: false, order: 7, validation: { rule: schema.enum(['en', 'de', 'nl']) } },
    status: { required: true, order: 8, fillable: true, default: 'open', validation: { rule: schema.enum(['open', 'upheld', 'dismissed']) } },
    handled_by: { required: false, order: 9, validation: { rule: schema.number().integer().min(1) } },
    handled_at: { required: false, order: 10, validation: { rule: schema.string().max(64) } },
  },
})
