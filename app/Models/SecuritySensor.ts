import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * Physical perimeter, asset, fence, and guardian-dog sensors feeding the
 * multi-modal fusion engine and heartbeat/jamming watchdog.
 */
export default defineModel({
  name: 'SecuritySensor',
  table: 'security_sensors',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'farm_status_heartbeat_idx', columns: ['farm_id', 'status', 'last_heartbeat_at'] },
    { name: 'status_heartbeat_idx', columns: ['status', 'last_heartbeat_at'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
    useApi: {
      uri: 'security-sensors',
      routes: ['index', 'show'],
      middleware: ['auth', 'farm-scope'],
    },
  },

  belongsTo: ['Farm', 'Field'],

  attributes: {
    farm_id: {
      required: true,
      order: 0,
      fillable: true,
      validation: { rule: schema.number() },
    },

    field_id: {
      required: false,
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

    kind: {
      required: true,
      order: 2,
      fillable: true,
      validation: {
        rule: schema.enum([
          'thermal_camera',
          'gate_contact',
          'fence_energiser',
          'fuel_ultrasonic',
          'rtk_tamper',
          'copper_loop',
          'machinery_tracker',
          'chemical_store',
          'fire_thermal',
          'seismic_radar',
          'acoustic_node',
          'dock_tamper',
          'ups_power',
          'guardian_collar',
          'barn_life_support',
          'battery_bms',
          'wash_bay',
          'water_trough',
          'slurry_gas',
          'silo_thermal',
          'irrigation_valve',
          'adsb_flarm',
          'rf_spectrum',
          'camera_tamper',
        ]),
      },
    },

    zone_label: {
      required: false,
      order: 3,
      fillable: true,
      default: 'Yard',
      validation: { rule: schema.string().max(120) },
    },

    status: {
      required: false,
      order: 4,
      fillable: true,
      default: 'online',
      validation: { rule: schema.enum(['online', 'degraded', 'offline', 'tampered', 'maintenance']) },
    },

    /** Transport link carrying heartbeats and triggers. */
    transport: {
      required: false,
      order: 5,
      fillable: true,
      default: 'poe',
      validation: { rule: schema.enum(['poe', 'lorawan', 'lte', 'ble', 'uwb', 'starlink']) },
    },

    /** Last measured reading (e.g. fence kV, fuel %, temperature C). */
    last_reading: {
      required: false,
      order: 6,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(160) },
    },

    battery_percent: {
      required: false,
      order: 7,
      fillable: true,
      default: 100,
      validation: { rule: schema.number().min(0).max(100) },
    },

    ups_on_battery: {
      required: false,
      order: 8,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },

    last_heartbeat_at: {
      required: false,
      order: 9,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    x: {
      required: false,
      order: 10,
      fillable: true,
      validation: { rule: schema.number().min(0).max(1) },
    },

    y: {
      required: false,
      order: 11,
      fillable: true,
      validation: { rule: schema.number().min(0).max(1) },
    },
  },
})
