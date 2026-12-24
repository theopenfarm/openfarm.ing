import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * The photo a person took of a finding they added by hand: one JPEG per
 * finding, with everything the camera wrote about place and device removed.
 *
 * Kept in the database, so the nightly backup, a restore and the deletion of
 * the holding all include it. `app/Support/finding-photos.ts` bounds its size.
 */
export default defineModel({
  name: 'DetectionPhoto',
  table: 'detection_photos',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  belongsTo: ['Farm', 'Detection'],
  indexes: [
    { name: 'detection_unique', columns: ['detection_id'], unique: true },
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  attributes: {
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    detection_id: { required: true, validation: { rule: schema.number().required() } },
    sha256: { required: true, validation: { rule: schema.string().max(64) } },
    byte_length: { required: true, validation: { rule: schema.number() } },
    /**
     * The bytes (app/Support/stored-files.ts). The generator declares it TEXT, which keeps bytes in SQLite as they are.
     * Rows from before this column hold them in `content_base64`, until the nightly sweep moves them over.
     */
    content: { required: false, type: 'binary', hidden: true },
    content_base64: { required: true, type: 'text', hidden: true, validation: { rule: schema.string() } },
  },
})
