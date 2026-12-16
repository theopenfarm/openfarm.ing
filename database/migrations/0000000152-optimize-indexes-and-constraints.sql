-- Add missing foreign-key and dashboard/scheduler lookup indexes,
-- and drop redundant double-prefixed unique indexes superseded by
-- single-prefixed unique indexes.

-- Foreign-key and common filter indexes
CREATE INDEX IF NOT EXISTS "fields_farm_id_index" ON "fields" ("farm_id");
CREATE INDEX IF NOT EXISTS "fields_farm_status_index" ON "fields" ("farm_id", "status");

CREATE INDEX IF NOT EXISTS "drones_farm_id_index" ON "drones" ("farm_id");
CREATE INDEX IF NOT EXISTS "drones_farm_status_index" ON "drones" ("farm_id", "status");

CREATE INDEX IF NOT EXISTS "missions_farm_id_index" ON "missions" ("farm_id");
CREATE INDEX IF NOT EXISTS "missions_field_id_index" ON "missions" ("field_id");
CREATE INDEX IF NOT EXISTS "missions_drone_id_index" ON "missions" ("drone_id");
CREATE INDEX IF NOT EXISTS "missions_farm_status_flown_index" ON "missions" ("farm_id", "status", "flown_at");

CREATE INDEX IF NOT EXISTS "detections_mission_id_index" ON "detections" ("mission_id");
CREATE INDEX IF NOT EXISTS "detections_field_id_index" ON "detections" ("field_id");
CREATE INDEX IF NOT EXISTS "detections_status_index" ON "detections" ("status");

CREATE INDEX IF NOT EXISTS "treatment_maps_mission_id_index" ON "treatment_maps" ("mission_id");
CREATE INDEX IF NOT EXISTS "treatment_maps_field_id_index" ON "treatment_maps" ("field_id");

CREATE INDEX IF NOT EXISTS "farm_capabilities_farm_id_index" ON "farm_capabilities" ("farm_id");
CREATE INDEX IF NOT EXISTS "farm_capabilities_field_id_index" ON "farm_capabilities" ("field_id");
CREATE INDEX IF NOT EXISTS "farm_capabilities_slug_status_index" ON "farm_capabilities" ("feature_slug", "status");

CREATE INDEX IF NOT EXISTS "herds_farm_id_index" ON "herds" ("farm_id");
CREATE INDEX IF NOT EXISTS "herds_field_id_index" ON "herds" ("field_id");
CREATE INDEX IF NOT EXISTS "herds_farm_status_index" ON "herds" ("farm_id", "status");

CREATE INDEX IF NOT EXISTS "herd_moves_farm_id_index" ON "herd_moves" ("farm_id");
CREATE INDEX IF NOT EXISTS "herd_moves_herd_status_index" ON "herd_moves" ("herd_id", "status");
CREATE INDEX IF NOT EXISTS "herd_moves_mission_id_index" ON "herd_moves" ("mission_id");
CREATE INDEX IF NOT EXISTS "herd_moves_from_field_id_index" ON "herd_moves" ("from_field_id");
CREATE INDEX IF NOT EXISTS "herd_moves_to_field_id_index" ON "herd_moves" ("to_field_id");

CREATE INDEX IF NOT EXISTS "demo_requests_email_index" ON "demo_requests" ("email");
CREATE INDEX IF NOT EXISTS "demo_requests_status_index" ON "demo_requests" ("status");

CREATE INDEX IF NOT EXISTS "survey_evidence_lookup_index" ON "survey_evidence" ("principal_id", "farm_id", "field_id", "field_revision", "id");

-- Drop redundant double-prefixed unique indexes duplicated by later migrations
DROP INDEX IF EXISTS "missions_missions_uuid_unique";
DROP INDEX IF EXISTS "drones_drones_callsign_unique";
DROP INDEX IF EXISTS "drones_drones_uuid_unique";
DROP INDEX IF EXISTS "features_features_slug_unique";
DROP INDEX IF EXISTS "features_features_uuid_unique";
DROP INDEX IF EXISTS "detections_detections_uuid_unique";
DROP INDEX IF EXISTS "demo_requests_demo_requests_uuid_unique";
DROP INDEX IF EXISTS "fields_fields_slug_unique";
DROP INDEX IF EXISTS "fields_fields_uuid_unique";
DROP INDEX IF EXISTS "use_cases_use_cases_slug_unique";
DROP INDEX IF EXISTS "use_cases_use_cases_uuid_unique";
DROP INDEX IF EXISTS "farms_farms_slug_unique";
DROP INDEX IF EXISTS "farms_farms_uuid_unique";
