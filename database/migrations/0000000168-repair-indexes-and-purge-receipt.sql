-- Restore query indexes dropped during table rebuilds (migrations 156/157),
-- add missing holding farm_id indexes on security tables, and add a dedicated
-- purge_receipt_sha256 column so GDPR retention purges never overwrite
-- security_incidents.evidence_sha256 and break hash-chain verification.

CREATE INDEX IF NOT EXISTS "detections_mission_id_index" ON "detections" ("mission_id");
CREATE INDEX IF NOT EXISTS "detections_field_id_index" ON "detections" ("field_id");
CREATE INDEX IF NOT EXISTS "detections_status_index" ON "detections" ("status");

CREATE UNIQUE INDEX IF NOT EXISTS "treatment_maps_uuid_unique" ON "treatment_maps" ("uuid");
CREATE UNIQUE INDEX IF NOT EXISTS "farm_capabilities_uuid_unique" ON "farm_capabilities" ("uuid");

CREATE INDEX IF NOT EXISTS "perimeter_zones_farm_id_index" ON "perimeter_zones" ("farm_id");
CREATE INDEX IF NOT EXISTS "security_permits_farm_id_index" ON "security_permits" ("farm_id");

ALTER TABLE "security_incidents" ADD COLUMN "purge_receipt_sha256" TEXT;
