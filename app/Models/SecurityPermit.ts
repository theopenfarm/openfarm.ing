import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'
import { ownedFarmIds } from '../Support/farmer-ownership'

/**
 * Regulatory, GDPR/BDSG §4 signage, DPIA, night-aviation SORA, protected-species,
 * and licensed GewO §34a control-room compliance state for a holding.
 */
export default defineModel({
  name: 'SecurityPermit',
  table: 'security_permits',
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
    useApi: {
      uri: 'security-permits',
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

    sora_permit_ref: {
      required: false,
      order: 1,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(120) },
    },

    sora_expires_at: {
      required: false,
      order: 2,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    night_strobe_verified: {
      required: false,
      order: 3,
      fillable: true,
      default: false,
      validation: { rule: schema.boolean() },
    },

    gdpr_signage_verified_at: {
      required: false,
      order: 4,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    dpia_completed_at: {
      required: false,
      order: 5,
      fillable: true,
      validation: { rule: schema.string().max(40) },
    },

    /** JSON list of active regional wildlife / breeding-season rules (e.g. wolf protection). */
    protected_species_rules: {
      required: false,
      order: 6,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().max(8000) },
    },

    /** Optional licensed third-party security control centre (GewO §34a) name. */
    control_room_provider: {
      required: false,
      order: 7,
      fillable: true,
      default: '',
      validation: { rule: schema.string().max(160) },
    },

    /** HTTPS-only signed escalation webhook for licensed control room integration. */
    control_room_webhook_url: {
      required: false,
      order: 8,
      fillable: true,
      hidden: true,
      default: '',
      validation: { rule: schema.string().max(400) },
    },

    auto_escalate_seconds: {
      required: false,
      order: 9,
      fillable: true,
      default: 90,
      validation: { rule: schema.number().min(30).max(600) },
    },
  },
})
