import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * One fused farm security incident with GDPR retention bounds, legal-hold
 * locking, observation-only standoff proof, and tamper-evident SHA-256 chain.
 */
export default defineModel({
  name: 'SecurityIncident',
  table: 'security_incidents',
  // Every index on this table is declared here, so a generated table rebuild
  // recreates it (tests/unit/declared-indexes.test.ts holds this).
  indexes: [
    { name: 'farm_status_id_idx', columns: ['farm_id', 'status', 'id'] },
    { name: 'farm_id_desc_idx', columns: ['farm_id', 'id'] },
    { name: 'purge_scan_idx', columns: ['purged_at', 'legal_hold', 'retention_expires_at'] },
    { name: 'farm_field_threat_idx', columns: ['farm_id', 'field_id', 'threat_kind', 'status'] },
  ],
  primaryKey: 'id',
  autoIncrement: true,
  ownership: { field: 'farm_id', resolve: ownedFarmIds },

  traits: {
    useUuid: true,
    useTimestamps: true,
    observe: true,
    useApi: {
      uri: 'security-incidents',
      // No destroy: security and wildlife deterrence records are retention-managed
      // and purged via cryptographic deletion receipts only.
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

    threat_kind: {
      required: true,
      order: 1,
      fillable: true,
      validation: {
        rule: schema.enum([
          'intruder',
          'predator',
          'theft_fuel',
          'theft_machinery',
          'theft_rtk',
          'theft_livestock',
          'fence_fault',
          'fire_hotspot',
          'biosecurity',
          'jamming',
          'power_cut',
          'vandalism',
          'barn_life_support',
          'battery_thermal_runaway',
          'rogue_drone',
          'gnss_spoof',
          'duress_coercion',
          'gate_stuck_open',
          'irrigation_sabotage',
          'chemical_breach',
        ]),
      },
    },

    /** Classified species or object (e.g. wolf, wild_boar, fox, unknown_vehicle, human, hay_hotspot). */
    subject: {
      required: false,
      order: 2,
      fillable: true,
      default: 'unclassified',
      validation: { rule: schema.string().max(80) },
    },

    severity: {
      required: false,
      order: 3,
      fillable: true,
      default: 'medium',
      validation: { rule: schema.enum(['low', 'medium', 'high', 'critical']) },
    },

    /** 1 = silent diary, 2 = farmer critical alert, 3 = control-room/backup escalation. */
    escalation_tier: {
      required: false,
      order: 4,
      fillable: true,
      default: 2,
      validation: { rule: schema.number().min(1).max(3) },
    },

    confidence: {
      required: false,
      order: 5,
      fillable: true,
      default: 0.85,
      validation: { rule: schema.number().min(0).max(1) },
    },

    status: {
      required: false,
      order: 6,
      fillable: true,
      default: 'open',
      validation: { rule: schema.enum(['open', 'verifying', 'escalated', 'resolved', 'dismissed', 'suppressed']) },
    },

    zone_label: {
      required: false,
      order: 7,
      fillable: true,
      default: 'Yard',
      validation: { rule: schema.string().max(120) },
    },

    /** Asset or verification platform tasked: none, drone, ofr1_rover, fixed_only. */
    verification_platform: {
      required: false,
      order: 8,
      fillable: true,
      default: 'fixed_only',
      validation: { rule: schema.enum(['none', 'fixed_only', 'drone', 'ofr1_rover', 'dual_air_ground']) },
    },

    /** JSON array of correlated sensor events that produced this incident. */
    fused_triggers: {
      required: false,
      order: 9,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(12000) },
    },

    /** JSON array of human-approved or automated non-lethal response steps. */
    response_log: {
      required: false,
      order: 10,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(12000) },
    },

    /** Minimum horizontal standoff maintained during verification/deterrence (metres). */
    min_standoff_m: {
      required: false,
      order: 11,
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },

    /** True when hardware privacy masks clipped public roads/neighbours at ingest. */
    privacy_masked: {
      required: false,
      order: 12,
      fillable: true,
      default: true,
      validation: { rule: schema.boolean() },
    },

    /** True when flight stayed strictly inside registered property boundary. */
    boundary_compliant: {
      required: false,
      order: 13,
      fillable: true,
      default: true,
      validation: { rule: schema.boolean() },
    },

    summary: {
      required: false,
      order: 14,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(600) },
    },

    /** Farmer feedback label when dismissing false alarms (improves edge classifier). */
    feedback_label: {
      required: false,
      order: 15,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(120) },
    },

    retention_expires_at: {
      required: false,
      order: 16,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    legal_hold: {
      required: false,
      order: 17,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },

    legal_hold_case_ref: {
      required: false,
      order: 18,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(120) },
    },

    legal_hold_by: {
      required: false,
      order: 19,
      fillable: true,
      validation: { rule: schema.number() },
    },

    prev_hash: {
      required: false,
      order: 20,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(64) },
    },

    evidence_sha256: {
      required: false,
      order: 21,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(64) },
    },

    purged_at: {
      required: false,
      order: 22,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    purge_receipt_sha256: {
      required: false,
      order: 23,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(64) },
    },
  },
})
