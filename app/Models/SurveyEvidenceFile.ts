import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

/** Original bytes from the copy checked by Drone, published in the same database transaction as the receipt. */
export default defineModel({
  name: 'SurveyEvidenceFile',
  table: 'survey_evidence_files',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: [{ model: 'SurveyEvidence', foreignKey: 'evidence_id', onDelete: 'restrict' }],
  indexes: [
    { name: 'survey_evidence_files_path_unique', columns: ['evidence_id', 'relative_path'], unique: true },
  ],
  attributes: {
    evidence_id: { required: true, validation: { rule: schema.number() } },
    relative_path: { required: true, validation: { rule: schema.string().max(240) } },
    sha256: { required: true, validation: { rule: schema.string().max(64) } },
    byte_length: { required: true, validation: { rule: schema.number() } },
    /**
     * The bytes (app/Support/stored-files.ts). The generator declares it TEXT, which keeps bytes in SQLite as they are.
     * Rows from before this column hold them in `content_base64`, until the nightly sweep moves them over.
     */
    content: { required: false, type: 'binary', hidden: true },
    content_base64: { required: true, type: 'text', hidden: true, validation: { rule: schema.string() } },
  },
})
