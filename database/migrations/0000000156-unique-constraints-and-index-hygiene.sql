-- Pass 3 schema hardening: prevent duplicate concurrent capabilities, scheduled
-- flights, and live herding moves at the database layer, and drop the last two
-- double-prefixed duplicate unique indexes missed by migration 152.

-- Never choose a winning mission, approval or live drive by row number.
-- Conflicting legacy work must be reconciled explicitly. A unique-index
-- violation stops the migration and leaves all records available for review.
CREATE UNIQUE INDEX IF NOT EXISTS farm_capabilities_farm_slug_unique
  ON farm_capabilities (farm_id, feature_slug);

CREATE UNIQUE INDEX IF NOT EXISTS missions_field_purpose_scheduled_unique
  ON missions (field_id, purpose)
  WHERE status = 'scheduled' AND field_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS herd_moves_herd_live_unique
  ON herd_moves (herd_id)
  WHERE status IN ('planned', 'authorised', 'flying');

-- Drop remaining double-prefixed duplicate unique indexes.
DROP INDEX IF EXISTS treatment_maps_treatment_maps_uuid_unique;
DROP INDEX IF EXISTS farm_capabilities_farm_capabilities_uuid_unique;
