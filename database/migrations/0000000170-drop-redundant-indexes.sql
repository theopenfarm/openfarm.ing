-- Drop duplicate/left-prefix redundant indexes introduced across migrations 166, 168, and 169.
-- `security_incidents_retention_purge_idx` duplicates `idx_security_incidents_purge_scan`
-- on (purged_at, legal_hold, retention_expires_at).
-- `detections_field_id_index` is a strict left-prefix duplicate of `detections_field_status_idx`
-- on (field_id, status).

DROP INDEX IF EXISTS "security_incidents_retention_purge_idx";
DROP INDEX IF EXISTS "detections_field_id_index";
