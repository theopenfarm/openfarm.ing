import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * A picture on a farm's public page: its logo, its cover, one of the gallery,
 * the one of a post or a product, or one that a customer added to a review.
 *
 * A JPEG with everything the camera wrote about place and device removed, kept
 * in the database so the nightly backup, a restore and the deletion of the
 * holding all include it. `app/Support/farms/photos.ts` bounds how many.
 */
export default defineModel({
  name: 'FarmPhoto',
  table: 'farm_photos',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  belongsTo: ['FarmProfile'],
  indexes: [
    { name: 'profile_kind_index', columns: ['farm_profile_id', 'kind'] },
    { name: 'review_index', columns: ['farm_review_id'] },
  ],
  attributes: {
    farm_profile_id: { required: true, validation: { rule: schema.number().integer().min(1) } },
    kind: { required: true, default: 'gallery', validation: { rule: schema.enum(['cover', 'logo', 'gallery', 'post', 'product', 'review']) } },
    /** What the picture shows, which is also its text for a screen reader. */
    caption: { required: false, validation: { rule: schema.string().max(200) } },
    sha256: { required: true, validation: { rule: schema.string().max(64) } },
    byte_length: { required: true, validation: { rule: schema.number() } },
    /** The bytes. The generator declares it TEXT, which keeps bytes in SQLite as they are. */
    content: { required: true, type: 'binary', hidden: true },
    /** Taken down by staff: kept for the owner's appeal, shown to nobody else. */
    hidden_at: { required: false, validation: { rule: schema.string().max(64) } },
    /** The review a customer's picture belongs to. */
    farm_review_id: { required: false, validation: { rule: schema.number().integer().min(1) } },
  },
})
