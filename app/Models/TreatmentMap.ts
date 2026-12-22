import { defineModel } from '@stacksjs/orm'
import { ownedFarmIds } from '../Support/farmer-ownership'
import * as seed from '../Support/factories'
import { schema } from '@stacksjs/validation'

/**
 * The prescription a flight produces: the zones a machine should treat, and
 * nothing else.
 *
 * `treated_hectares` against the field's own area is the number the whole
 * product is arguing about, so it is stored rather than derived at read time.
 */
export default defineModel({
  name: 'TreatmentMap',
  table: 'treatment_maps',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'farm_id_desc_idx', columns: ['farm_id', 'id'] },
    { name: 'mission_id_index', columns: ['mission_id'] },
    // Starts with field_id, so it also serves reads by field alone.
    { name: 'field_status_idx', columns: ['field_id', 'status'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  // Scoped by holding, like every other farm table: the caller's farm ids are
  // a short list, where the flights a holding has flown grow without bound.
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useSeeder: { count: 18 },
    useUuid: true,
    useTimestamps: true,
    useApi: {
      uri: 'treatment-maps',
      routes: ['index', 'show'],
      // A holding's operating data, never public.
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm', 'Mission', 'Field'],

  attributes: {
    approval_snapshot: {
      required: false,
      fillable: false,
      validation: { rule: schema.string().max(1048576) },
    },

    /*
     * The relation keys are declared so the API can see them.
     *
     * Writable and filterable columns are built from a model's attributes, so
     * an undeclared key cannot be set by a POST or narrowed with `?key=` -
     * which is what every tenant-scoped read needs. The seeder still wires
     * them: a declared key that comes out empty is filled from the parent it
     * points at.
     */
    /** The holding it belongs to, copied from the flight so reads scope by farm. */
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** The flight this prescription came out of. */
    mission_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** The parcel it applies to. */
    field_id: {
      required: false,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** What the machine applies, or the mechanical operation performed. */
    product: {
      required: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.string().max(160) },
      factory: () => 'Herbicide',
    },

    /** Ordered zones: [{ x, y, w, h, rate }] in normalised field space. */
    zones: {
      required: false,
      order: 2,
      fillable: true,
      validation: { rule: schema.string().max(20000) },
      factory: () => '[]',
    },

    treated_hectares: {
      required: false,
      order: 3,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.float({ min: 0.2, max: 12 }),
    },

    field_hectares: {
      required: false,
      order: 4,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.int({ min: 5, max: 90 }),
    },

    /** Litres or kilograms per hectare across the treated zones. */
    rate_per_hectare: {
      required: false,
      order: 5,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.float({ min: 0.5, max: 200 }),
    },

    /** The file a terminal actually loads. */
    format: {
      required: false,
      order: 6,
      fillable: true,
      default: 'isoxml',
      validation: { rule: schema.enum(['isoxml', 'shapefile', 'geojson', 'csv']) },
      factory: () => 'isoxml',
    },

    status: {
      required: false,
      order: 7,
      fillable: true,
      default: 'ready',
      validation: { rule: schema.enum(['draft', 'ready', 'applied', 'superseded']) },
      factory: () => 'ready',
    },

    notes: {
      required: false,
      order: 8,
      fillable: true,
      validation: { rule: schema.string().max(600) },
      factory: faker => seed.missionNote(faker),
    },
  },
})
