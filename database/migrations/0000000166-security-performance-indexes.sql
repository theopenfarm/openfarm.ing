-- Composite performance indexes for Farm & Property Security tables
CREATE INDEX IF NOT EXISTS "idx_security_incidents_farm_status_id"
  ON "security_incidents" ("farm_id", "status", "id" DESC);

CREATE INDEX IF NOT EXISTS "idx_security_incidents_purge_scan"
  ON "security_incidents" ("purged_at", "legal_hold", "retention_expires_at");

CREATE INDEX IF NOT EXISTS "idx_security_incidents_farm_field_threat"
  ON "security_incidents" ("farm_id", "field_id", "threat_kind", "status");

CREATE INDEX IF NOT EXISTS "idx_security_sensors_farm_status"
  ON "security_sensors" ("farm_id", "status", "last_heartbeat_at");

CREATE INDEX IF NOT EXISTS "idx_authorized_presences_lookup"
  ON "authorized_presences" ("farm_id", "identifier", "revoked_at");
