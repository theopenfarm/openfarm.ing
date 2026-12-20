-- Four indexes were made by hand under `idx_*` names, which a model cannot
-- declare: the generator prefixes every declared index with its table. The
-- models now declare them as `<table>_*`, so a generated table rebuild keeps
-- them. Create each under its declared name before dropping the old one, so
-- the table is never without it. Rerunning changes nothing.
CREATE INDEX IF NOT EXISTS "security_incidents_purge_scan_idx" ON "security_incidents" ("purged_at", "legal_hold", "retention_expires_at");
DROP INDEX IF EXISTS "idx_security_incidents_purge_scan";

CREATE INDEX IF NOT EXISTS "security_incidents_farm_field_threat_idx" ON "security_incidents" ("farm_id", "field_id", "threat_kind", "status");
DROP INDEX IF EXISTS "idx_security_incidents_farm_field_threat";

-- Superseded by the declared security_incidents_farm_status_id_idx (migration 189).
DROP INDEX IF EXISTS "idx_security_incidents_farm_status_id";

CREATE INDEX IF NOT EXISTS "authorized_presences_lookup_index" ON "authorized_presences" ("farm_id", "identifier", "revoked_at");
DROP INDEX IF EXISTS "idx_authorized_presences_lookup";

CREATE INDEX IF NOT EXISTS "security_sensors_farm_status_heartbeat_idx" ON "security_sensors" ("farm_id", "status", "last_heartbeat_at");
DROP INDEX IF EXISTS "idx_security_sensors_farm_status";
