import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/**
 * Where a drone was during one flight, second by second, so the flight can be
 * played back.
 *
 * Sent by the drone after it lands (`source` drone). The demonstration
 * holdings carry made-up ones (`source` sample), and every page that plays one
 * says which of the two it is. `app/Support/flight-recordings.ts` reads and
 * writes them.
 */
export default defineModel({
  name: 'FlightTrack',
  table: 'flight_tracks',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  belongsTo: ['Farm', 'Mission'],
  indexes: [
    { name: 'mission_unique', columns: ['mission_id'], unique: true },
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  attributes: {
    farm_id: { required: true, validation: { rule: schema.number().required() } },
    mission_id: { required: true, validation: { rule: schema.number().required() } },
    source: { required: true, default: 'drone', validation: { rule: schema.enum(['drone', 'sample']) } },
    /** The moment the first point was taken: the clock every offset counts from. */
    started_at: { required: true, validation: { rule: schema.string().max(40) } },
    duration_seconds: { required: true, validation: { rule: schema.float().min(0) } },
    /** `[[seconds, latitude, longitude, altitude m, heading deg, battery %], ...]`, the last two may be null. */
    points: { required: true, type: 'text', hidden: true, validation: { rule: schema.string() } },
    /** On a herd drive, the middle of the mob: `[[seconds, latitude, longitude], ...]`. */
    mob_points: { required: false, type: 'text', hidden: true, validation: { rule: schema.string() } },
  },
})
