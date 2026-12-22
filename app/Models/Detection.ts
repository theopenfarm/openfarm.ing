import { defineModel } from '@stacksjs/orm'
import { ownedFarmIds } from '../Support/farmer-ownership'
import * as seed from '../Support/factories'
import { schema } from '@stacksjs/validation'

/**
 * One thing found on a flight or by a person walking the field, located to a
 * patch of ground.
 *
 * Positions are stored in normalised field space (0..1 on each axis) alongside
 * the real coordinate, so a detection can be drawn on the field map without
 * every renderer needing a projection.
 */
export default defineModel({
  name: 'Detection',
  table: 'detections',
  // Declared here, not only in hand-written migrations, so a table rebuild
  // recreates them: the flight report reads by mission, the review queue by
  // status, and the field map by field and status.
  indexes: [
    { name: 'farm_id_desc_idx', columns: ['farm_id', 'id'] },
    { name: 'mission_id_index', columns: ['mission_id'] },
    { name: 'status_index', columns: ['status'] },
    { name: 'field_status_idx', columns: ['field_id', 'status'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  // Scoped by holding, like every other farm table: the caller's farm ids are
  // a short list, where the flights a holding has flown grow without bound.
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useSeeder: { count: 180 },
    useUuid: true,
    useTimestamps: true,
    useApi: {
      uri: 'detections',
      routes: ['index', 'show'],
      // A holding's operating data, never public.
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm', 'Mission', 'Field'],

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
    /** The holding it belongs to, copied from the flight so reads scope by farm. */
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** The flight that found it, or null when a person added it by hand. */
    mission_id: {
      required: false,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /** Denormalised from the flight, for per-field counts. */
    field_id: {
      required: false,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
      factory: () => null,
    },

    /**
     * `fence` is what a downed or damaged fence section is filed as.
     *
     * `livestock-and-fences` has promised a fence condition log since the
     * catalog was written, and until this there was no kind that could hold
     * one. It is also the finding that raises a `fence_breach` herding move,
     * which is the difference between a drone that notices stock are out and
     * one that puts them back.
     */
    kind: {
      required: true,
      order: 1,
      fillable: true,
      validation: {
        rule: schema.enum(['weed', 'disease', 'pest', 'nutrient', 'moisture', 'compaction', 'wildlife', 'gap', 'livestock', 'fence', 'intruder', 'perimeter']),
      },
      factory: faker => seed.findingKind(faker),
    },

    /** What it is, in the grower's language. */
    label: {
      required: true,
      order: 2,
      fillable: true,
      validation: { rule: schema.string().max(160) },
      factory: () => seed.findingLabel(),
    },

    /** Model confidence, 0..1. Anything low is queued for human review. */
    confidence: {
      required: false,
      order: 3,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0).max(1) },
      factory: faker => faker.number.float({ min: 0.5, max: 1 }),
    },

    severity: {
      required: false,
      order: 4,
      fillable: true,
      default: 'low',
      validation: { rule: schema.enum(['low', 'medium', 'high']) },
      factory: () => seed.findingSeverity(),
    },

    area_m2: {
      required: false,
      order: 5,
      fillable: true,
      default: 0,
      validation: { rule: schema.float().min(0) },
      factory: faker => faker.number.int({ min: 4, max: 4000 }),
    },

    /** Normalised position in field space, 0..1. */
    x: {
      required: false,
      order: 6,
      fillable: true,
      validation: { rule: schema.float().min(0).max(1) },
      factory: faker => faker.number.float({ min: 0, max: 1 }),
    },

    y: {
      required: false,
      order: 7,
      fillable: true,
      validation: { rule: schema.float().min(0).max(1) },
      factory: faker => faker.number.float({ min: 0, max: 1 }),
    },

    latitude: {
      required: false,
      order: 8,
      fillable: true,
      validation: { rule: schema.float().min(-90).max(90) },
      factory: faker => seed.latitude(faker),
    },

    longitude: {
      required: false,
      order: 9,
      fillable: true,
      validation: { rule: schema.float().min(-180).max(180) },
      factory: faker => seed.longitude(faker),
    },

    status: {
      required: false,
      order: 10,
      fillable: true,
      default: 'open',
      validation: { rule: schema.enum(['open', 'review', 'confirmed', 'treated', 'dismissed']) },
      factory: () => 'open',
    },
  },
})
