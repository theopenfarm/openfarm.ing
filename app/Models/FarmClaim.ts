import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedUserIds } from '../Support/farmer-ownership'

/**
 * Somebody saying a listed farm is theirs, and how that was settled.
 *
 * Proven by a code sent to the address on the listing, by a file on the
 * website on the listing, or by staff who look into it
 * (`app/Support/farms/claims.ts`).
 */
export default defineModel({
  name: 'FarmClaim',
  table: 'farm_claims',
  indexes: [
    { name: 'open_unique', columns: ['farm_profile_id', 'user_id'], unique: true, where: 'status = \'pending\'' },
    { name: 'status_index', columns: ['status'] },
    { name: 'user_id_index', columns: ['user_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'user_id', resolve: ownedUserIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  belongsTo: ['FarmProfile', 'User'],

  attributes: {
    farm_profile_id: { required: true, order: 0, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    user_id: { required: true, order: 1, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    /** The claimant's own holding to connect; empty makes a new one from the listing. */
    target_farm_id: { required: false, order: 2, fillable: true, validation: { rule: schema.number().integer().min(1) } },
    method: { required: true, order: 3, fillable: true, default: 'review', validation: { rule: schema.enum(['email', 'website', 'review']) } },
    status: { required: true, order: 4, fillable: true, default: 'pending', validation: { rule: schema.enum(['pending', 'approved', 'rejected', 'withdrawn']) } },
    role: { required: true, order: 5, fillable: true, default: 'owner', validation: { rule: schema.enum(['owner', 'family', 'manager']) } },
    /** What the claimant wrote for staff, and a number to call them on. */
    message: { required: false, order: 6, fillable: true, type: 'text', validation: { rule: schema.string().max(1000) } },
    phone: { required: false, order: 7, fillable: true, validation: { rule: schema.string().max(40) } },
    /** A digest of the code last sent, never the code. */
    code_hash: { required: false, order: 8, hidden: true, validation: { rule: schema.string().max(64) } },
    code_expires_at: { required: false, order: 9, validation: { rule: schema.string().max(64) } },
    code_attempts: { required: true, order: 10, default: 0, validation: { rule: schema.number().integer().min(0) } },
    /** What the file on the farm's website has to say. */
    website_token: { required: false, order: 11, hidden: true, validation: { rule: schema.string().max(64) } },
    decided_by: { required: false, order: 12, validation: { rule: schema.number().integer().min(1) } },
    decided_at: { required: false, order: 13, validation: { rule: schema.string().max(64) } },
    decision_note: { required: false, order: 14, validation: { rule: schema.string().max(500) } },
  },
})
