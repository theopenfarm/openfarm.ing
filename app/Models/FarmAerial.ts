import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * An aerial photo of part of a holding, from the public survey authority
 * whose ground it is. Fields that lie together share one; a holding whose
 * fields lie far apart has several.
 *
 * Only the photo is stored. Outlines, names and gates are drawn over it from
 * the fields themselves each time, so they are never out of date.
 */
export default defineModel({
  name: 'FarmAerial',
  table: 'farm_aerials',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  belongsTo: ['Farm'],
  indexes: [
    { name: 'farm_part_unique', columns: ['farm_id', 'part'], unique: true },
  ],
  attributes: {
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    /** The photographed rectangle as `west,south,east,north`: other ground is another photo. */
    part: { required: true, validation: { rule: schema.string().max(80) } },
    /** `none`: nobody publishes a photo of this place. `failed`: asked, and got no usable answer. */
    outcome: { required: true, validation: { rule: schema.enum(['picture', 'none', 'failed']) } },
    /** The key of the authority in `app/Support/aerial/sources.ts`. */
    source: { required: false, validation: { rule: schema.string().max(20) } },
    checked_at: { required: true, validation: { rule: schema.string() } },
    sha256: { required: false, validation: { rule: schema.string().max(64) } },
    byte_length: { required: true, default: 0, validation: { rule: schema.number().min(0) } },
    content_base64: { required: false, type: 'text', hidden: true, validation: { rule: schema.string() } },
  },
})
