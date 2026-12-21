-- Survey evidence used to be imported in one transaction, so every receipt
-- already stored has all of its files. Mark those committed; a receipt whose
-- stored dataset files do not add up to the count it recorded stays
-- unmarked, and is never shown. Rerunning changes nothing.
UPDATE survey_evidence
SET files_committed_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)
WHERE files_committed_at IS NULL
  AND json_extract(verification_json, '$.datasetFiles') = (
    SELECT COUNT(*) FROM survey_evidence_files f
    WHERE f.evidence_id = survey_evidence.id
      AND f.relative_path LIKE 'dataset/%'
      AND f.relative_path <> 'dataset/manifest.json'
  );
