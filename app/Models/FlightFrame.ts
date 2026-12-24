import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * One picture from the drone's own camera, taken at a known second of a
 * flight, so a replay shows what the drone saw where it was.
 *
 * Small JPEGs with the camera's own notes removed, kept in the database like
 * `DetectionPhoto`, so a backup, a restore and the deletion of the holding all
 * include them. A picture can show people, so they go after sixty days.
 */
export default defineModel({
  name: 'FlightFrame',
  table: 'flight_frames',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  belongsTo: ['Farm', 'Mission'],
  indexes: [
    { name: 'mission_sequence_unique', columns: ['mission_id', 'sequence'], unique: true },
    { name: 'farm_id_index', columns: ['farm_id'] },
    { name: 'created_at_index', columns: ['created_at'] },
  ],
  attributes: {
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    mission_id: { required: true, validation: { rule: schema.number().required() } },
    /** Counts up from 1 in the order the pictures were taken. */
    sequence: { required: true, validation: { rule: schema.number().min(1) } },
    /** Seconds since the track's `started_at`. */
    offset_seconds: { required: true, validation: { rule: schema.float().min(0) } },
    latitude: { required: true, validation: { rule: schema.float().min(-90).max(90) } },
    longitude: { required: true, validation: { rule: schema.float().min(-180).max(180) } },
    altitude_m: { required: false, validation: { rule: schema.float() } },
    heading_deg: { required: false, validation: { rule: schema.float() } },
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
