import { defineModel } from '@stacksjs/orm'
import { ownedFarmIds } from '../Support/farmer-ownership'
import { schema } from '@stacksjs/validation'

/** An aircraft in the fleet, and the dock it returns to. */
export default defineModel({
  name: 'Drone',
  table: 'drones',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'farm_status_index', columns: ['farm_id', 'status'] },
    { name: 'device_key_hash_unique', columns: ['device_key_hash'], unique: true },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useSeeder: { count: 5 },
    useUuid: true,
    useTimestamps: true,
    useApi: {
      uri: 'drones',
      routes: ['index', 'show'],
      // A holding's operating data, never public.
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm'],
  hasMany: ['Mission'],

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
    /** The holding the aircraft is stationed at. */
    farm_id: {
      required: false,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    callsign: {
      required: true,
      unique: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.string().min(2).max(40) },
      factory: faker => `OF-${faker.string.alphanumeric(4).toUpperCase()}`,
    },

    model: {
      required: true,
      order: 2,
      fillable: true,
      validation: { rule: schema.string().max(80) },
      factory: () => 'Scout',
    },

    /**
     * The payload fitted, which decides what the aircraft can be tasked with.
     *
     * `speaker` is not a sensor, and that is the point: a herding aircraft
     * carries a directional speaker, because a mob responds to sound at a
     * distance where it would ignore an airframe. Keeping it in the same enum
     * is what lets the scheduler answer "which aircraft can fly this
     * capability" with one column.
     */
    payload: {
      required: true,
      order: 3,
      fillable: true,
      validation: {
        rule: schema.enum(['rgb', 'multispectral', 'thermal', 'lidar', 'hopper', 'speaker']),
        message: { enum: 'Payload must be rgb, multispectral, thermal, lidar, hopper or speaker' },
      },
      factory: () => 'multispectral',
    },

    status: {
      required: false,
      order: 4,
      fillable: true,
      default: 'docked',
      validation: { rule: schema.enum(['docked', 'in_flight', 'charging', 'maintenance', 'offline']) },
      factory: () => 'docked',
    },

    /** The dock this aircraft belongs to. */
    station: {
      required: false,
      order: 5,
      fillable: true,
      validation: { rule: schema.string().max(120) },
      factory: faker => `${faker.location.city()} dock`,
    },

    battery_percent: {
      required: false,
      order: 6,
      fillable: true,
      default: 100,
      validation: { rule: schema.number().min(0).max(100) },
      factory: faker => faker.number.int({ min: 20, max: 100 }),
    },

    flight_hours: {
      required: false,
      order: 7,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.int({ min: 0, max: 900 }),
    },

    /*
     * What a connected drone reports about itself on every check-in
     * (`Support/drone/link.ts`). Nobody types these in, and a value the drone
     * never sent stays empty, which the logbook shows as not recorded.
     */
    serial_number: {
      required: false,
      order: 8,
      fillable: true,
      validation: { rule: schema.string().max(64) },
      factory: () => null,
    },

    battery_cycles: {
      required: false,
      order: 9,
      fillable: true,
      validation: { rule: schema.number().min(0) },
      factory: () => null,
    },

    hours_since_inspection: {
      required: false,
      order: 10,
      fillable: true,
      validation: { rule: schema.float().min(0) },
      factory: () => null,
    },

    /** Where it stands when docked, to work out how far each field is. */
    latitude: {
      required: false,
      order: 11,
      fillable: true,
      validation: { rule: schema.float() },
      factory: () => null,
    },

    longitude: {
      required: false,
      order: 12,
      fillable: true,
      validation: { rule: schema.float() },
      factory: () => null,
    },

    last_seen_at: {
      required: false,
      order: 13,
      fillable: true,
      validation: { rule: schema.string().max(40) },
      factory: () => null,
    },

    /** Why it is not flying right now (`Support/drone/dispatch.ts`); empty when nothing holds it. */
    hold_reason: {
      required: false,
      order: 14,
      fillable: true,
      validation: { rule: schema.string().max(40) },
      factory: () => null,
    },

    /*
     * The papers a flight without a pilot beside it needs. A drone supplied
     * with its papers brings them along; otherwise the holding enters them once.
     */
    operator_registration_id: {
      required: false,
      order: 15,
      fillable: true,
      validation: { rule: schema.string().max(60) },
      factory: () => null,
    },

    insurance_expires_at: {
      required: false,
      order: 16,
      fillable: true,
      validation: { rule: schema.string().max(40) },
      factory: () => null,
    },

    flight_permit_ref: {
      required: false,
      order: 17,
      fillable: true,
      validation: { rule: schema.string().max(120) },
      factory: () => null,
    },

    flight_permit_expires_at: {
      required: false,
      order: 18,
      fillable: true,
      validation: { rule: schema.string().max(40) },
      factory: () => null,
    },

    /** SHA-256 of the key the drone signs in with. Empty once it is disconnected. */
    device_key_hash: {
      required: false,
      order: 19,
      fillable: false,
      hidden: true,
      validation: { rule: schema.string().max(64) },
    },
  },
})
