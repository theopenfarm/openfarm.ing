import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** Immutable receipt for one verified synthetic survey and the field revision it used. */
export default defineModel({
  name: 'SurveyEvidence',
  table: 'survey_evidence',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Farm', 'Field'],
  traits: { useTimestamps: true },
  indexes: [
    { name: 'survey_evidence_scope_attempt_unique', columns: ['principal_id', 'farm_id', 'field_id', 'attempt_sha256'], unique: true },
    { name: 'lookup_index', columns: ['principal_id', 'farm_id', 'field_id', 'field_revision', 'id'] },
    // Export, erasure and the demo sync read a holding's evidence by farm.
    { name: 'farm_id_index', columns: ['farm_id'] },
  ],
  attributes: {
    // The account that imported it. No key: `users` belongs to the framework's
    // schema, which the migrations of this app cannot point at.
    principal_id: { required: true, foreignKey: false, validation: { rule: schema.number() } },
    farm_id: { required: true, validation: { rule: schema.number() } },
    field_id: { required: true, validation: { rule: schema.number() } },
    field_revision: { required: true, validation: { rule: schema.string().max(64) } },
    attempt_sha256: { required: true, validation: { rule: schema.string().max(64) } },
    source_sha256: { required: true, validation: { rule: schema.string().max(64) } },
    verifier_sha256: { required: true, validation: { rule: schema.string().max(64) } },
    status: { required: true, validation: { rule: schema.enum(['completed', 'incomplete', 'aborted', 'blocked']) } },
    verification_json: { required: true, type: 'text', hidden: true, validation: { rule: schema.string() } },
    // Set once every source file is stored. Until then the receipt is still
    // being imported and nothing reads it; an import that fails removes it.
    files_committed_at: { validation: { rule: schema.string() } },
  },
})
