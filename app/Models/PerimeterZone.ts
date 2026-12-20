import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * Property-line geofence, GDPR hardware privacy masks (roads, footpaths,
 * neighbouring homes), and quiet-hours neighbour sectors for a holding.
 */
export default defineModel({
  name: 'PerimeterZone',
  table: 'perimeter_zones',
  indexes: [
    { name: 'current_farm_unique', columns: ['farm_id'], unique: true, where: 'superseded_by_id IS NULL' },
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
    observe: true,
    useApi: {
      uri: 'perimeter-zones',
      routes: ['index', 'show'],
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm'],

  attributes: {
    // Existing installations can have multiple versions. Preserve their
    // original IDs and all values, with one current row per holding.
    superseded_by_id: {
      required: false,
      fillable: false,
      validation: { rule: schema.number() },
    },
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
    },

    name: {
      required: true,
      order: 1,
      fillable: true,
      validation: { rule: schema.string().min(2).max(160) },
    },

    /** Active farm-wide security operating mode. */
    security_mode: {
      required: false,
      order: 2,
      fillable: true,
      default: 'night_armed',
      validation: {
        rule: schema.enum(['working_day', 'night_armed', 'harvest_rush', 'lambing_calving', 'away_holiday']),
      },
    },

    /** Property boundary ring in normalised holding space `[[x, y], ...]`. */
    property_boundary: {
      required: false,
      order: 3,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(12000) },
    },

    /** Hardware privacy mask polygons clipped at ingest (roads, footpaths, neighbour windows). */
    privacy_masks: {
      required: false,
      order: 4,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(24000) },
    },

    /** Neighbouring residential bearings/polygons for Nachtruhe directional acoustic shaping. */
    quiet_zones: {
      required: false,
      order: 5,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(12000) },
    },

    /** Minimum horizontal standoff from uninvolved humans, in metres. */
    human_standoff_m: {
      required: false,
      order: 6,
      fillable: true,
      default: 30,
      validation: { rule: schema.number().min(20).max(150) },
    },

    /** Minimum altitude AGL for human observation standoff, in metres. */
    human_standoff_agl_m: {
      required: false,
      order: 7,
      fillable: true,
      default: 35,
      validation: { rule: schema.number().min(25).max(120) },
    },

    /** Default GDPR retention window for unconfirmed incident clips, in hours. */
    retention_hours: {
      required: false,
      order: 8,
      fillable: true,
      default: 72,
      validation: { rule: schema.number().min(1).max(720) },
    },

    /** SHA-256 digest of boundary + privacy_masks + quiet_zones verified before flight. */
    zone_digest_sha256: {
      required: false,
      order: 9,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(64) },
    },

    /** Opt-in anonymised cooperative Rural Watch threat sharing. */
    rural_watch_opt_in: {
      required: false,
      order: 10,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },
  },
})
