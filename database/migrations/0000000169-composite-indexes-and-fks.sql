-- Composite indexes for hot dashboard, security watchdog, and herding queries.
-- All statements are idempotent so upgrades on existing SQLite databases succeed cleanly.

CREATE INDEX IF NOT EXISTS "security_sensors_status_heartbeat_idx"
  ON "security_sensors" ("status", "last_heartbeat_at");

CREATE INDEX IF NOT EXISTS "security_incidents_farm_id_desc_idx"
  ON "security_incidents" ("farm_id", "id" DESC);

CREATE INDEX IF NOT EXISTS "security_incidents_retention_purge_idx"
  ON "security_incidents" ("purged_at", "legal_hold", "retention_expires_at");

CREATE INDEX IF NOT EXISTS "herd_moves_farm_status_id_idx"
  ON "herd_moves" ("farm_id", "status", "id" DESC);

CREATE INDEX IF NOT EXISTS "missions_farm_status_id_idx"
  ON "missions" ("farm_id", "status", "id" DESC);

CREATE INDEX IF NOT EXISTS "detections_field_status_idx"
  ON "detections" ("field_id", "status");

CREATE INDEX IF NOT EXISTS "treatment_maps_field_status_idx"
  ON "treatment_maps" ("field_id", "status");
