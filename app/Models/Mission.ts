import { defineModel } from '@stacksjs/orm'
import { ownedFarmIds } from '../Support/farmer-ownership'
import * as seed from '../Support/factories'
import { isUtcInstant } from '../Support/validation-guards'
import { schema } from '@stacksjs/validation'

/**
 * One flight over one field for one purpose.
 *
 * `purpose` is the feature slug the flight was tasked with, which is what ties
 * a capability in the catalog to the work that actually happens over a field.
 */
export default defineModel({
  name: 'Mission',
  table: 'missions',
  indexes: [
    { name: 'field_purpose_scheduled_unique', columns: ['field_id', 'purpose'], unique: true, where: "status = 'scheduled'" },
    // Not redundant beside the composites that start with farm_id: this one
    // hands back a holding's rows in id order, which the paged lists read
    // newest first, where (farm_id, status, id) would sort them all first.
    { name: 'farm_id_index', columns: ['farm_id'] },
    { name: 'field_id_index', columns: ['field_id'] },
    { name: 'drone_id_index', columns: ['drone_id'] },
    { name: 'farm_status_flown_index', columns: ['farm_id', 'status', 'flown_at'] },
    { name: 'farm_status_id_idx', columns: ['farm_id', 'status', 'id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useSeeder: { count: 24 },
    useUuid: true,
    useTimestamps: true,
    observe: true,
    useApi: {
      uri: 'missions',
      routes: ['index', 'show'],
      // A holding's operating data, never public.
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm', 'Field', 'Drone'],
  hasMany: ['Detection', 'TreatmentMap', 'HerdMove'],

  attributes: {
    /*
     * The relation keys are declared so the API can see them.
     *
     * Writable and filterable columns are built from a model's attributes, so
     * an undeclared key cannot be set by a POST or narrowed with `?key=` -
     * which is what every tenant-scoped read needs. The seeder still wires
     * them: a declared key that comes out empty is filled from the parent it
     * points at.
     */
    /** Denormalised from the field, so a holding’s flights are one query. */
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** The parcel flown. */
    field_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** The aircraft that flew it. */
    drone_id: {
      required: false,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** Feature slug this flight was tasked with. */
    purpose: {
      required: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.string().max(80) },
      factory: faker => seed.capability(faker),
    },

    status: {
      required: false,
      order: 2,
      fillable: true,
      default: 'scheduled',
      validation: {
        rule: schema.enum(['scheduled', 'flying', 'processing', 'complete', 'weather_cancelled', 'cancelled', 'failed']),
      },
      factory: () => 'complete',
    },

    flown_at: {
      required: false,
      order: 3,
      fillable: true,
      /*
       * A string, not `schema.date()`.
       *
       * This column holds a moment, not a day: the factory writes an ISO
       * timestamp and the demonstration flight is a dawn one. `schema.date()`
       * takes a `Date` or a date-only `YYYY-MM-DD` string and rejects every
       * datetime string, and a `Date` cannot be bound to SQLite, so there is
       * no value that satisfies both it and the driver. The string must still
       * be a full UTC instant, which is what every writer stores and what the
       * schedule sorts on.
       */
      validation: {
        rule: schema.string().max(40).custom(
          value => value == null || value === '' || isUtcInstant(value),
          'flown_at must be an ISO 8601 UTC date and time, e.g. 2026-04-18T06:40:00.000Z',
        ),
      },
      factory: faker => seed.flownOn(faker),
    },

    /**
     * The day, or first and last day, the farmer asked for: calendar days
     * (`2026-04-15`) on the holding's clock. A wish, not a plan the aircraft
     * follows: the cadence and the schedule read `flown_at` alone. Empty when
     * no day was given, which every page says as "date not set".
     */
    planned_from: {
      required: false,
      order: 12,
      fillable: true,
      validation: { rule: schema.string().max(10) },
      factory: () => null,
    },
    planned_until: {
      required: false,
      order: 13,
      fillable: true,
      validation: { rule: schema.string().max(10) },
      factory: () => null,
    },

    /** Ground covered on this flight. */
    planned_hectares: {
      required: false,
      fillable: true,
      validation: { rule: schema.float().min(0) },
    },
    hectares_covered: {
      required: false,
      order: 4,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.int({ min: 1, max: 90 }),
    },

    duration_minutes: {
      required: false,
      order: 5,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.int({ min: 6, max: 45 }),
    },

    /** Ground sample distance in centimetres per pixel. */
    resolution_cm: {
      required: false,
      order: 6,
      fillable: true,
      validation: { rule: schema.float().min(0) },
      factory: () => 1,
    },

    /** One line for the flight log. */
    summary: {
      required: false,
      order: 7,
      fillable: true,
      validation: { rule: schema.string().max(600) },
      factory: faker => seed.missionNote(faker),
    },

    /**
     * The stitched image of the field this flight produced.
     *
     * Only the address: the file is served from `public/` or a bucket, and an
     * orthomosaic is far too large to sit in a row. Empty until the stitch
     * has been attached, which is why every reader treats it as optional.
     */
    orthomosaic_url: {
      required: false,
      order: 9,
      fillable: true,
      validation: { rule: schema.string().max(600) },
      factory: () => '',
    },

    /**
     * Where the image sits in the field's own normalised space.
     *
     * `[minX, minY, maxX, maxY]`, 0..1 on each axis, matching the coordinates
     * the boundary and the detections already use. A stitch overflies the
     * boundary, so this is normally a little outside 0..1 on every side, and
     * without it the picture would be out of register with the markers drawn
     * over it.
     */
    orthomosaic_bounds: {
      required: false,
      order: 10,
      fillable: true,
      validation: { rule: schema.string().max(200) },
      factory: () => '',
    },

    /** Ground sample distance of the stitched output, usually coarser than the capture. */
    orthomosaic_resolution_cm: {
      required: false,
      order: 11,
      fillable: true,
      validation: { rule: schema.float().min(0) },
      factory: () => null,
    },

    /**
     * The route the drone was handed and how much of it is photographed, as
     * `{ basis, lines, flown }`, so it goes on after recharging instead of
     * starting over. `basis` names the outline, no-fly areas and camera the
     * lines were planned for; when one changes they are planned again.
     */
    route_progress: {
      required: false,
      hidden: true,
      fillable: false,
      order: 14,
      validation: { rule: schema.string().max(200000) },
    },

    /** Why a flight did not happen, when status says it did not. */
    cancellation_reason: {
      required: false,
      order: 8,
      fillable: true,
      validation: { rule: schema.string().max(300) },
      factory: () => '',
    },
  },
})
