-- Pass 3 schema hardening: prevent duplicate concurrent capabilities, scheduled
-- flights, and live herding moves at the database layer, and drop the last two
-- double-prefixed duplicate unique indexes missed by migration 152.

-- 1. Deduplicate any existing duplicate rows before enforcing unique indexes.
DELETE FROM farm_capabilities
WHERE id NOT IN (
  SELECT MAX(id) FROM farm_capabilities GROUP BY farm_id, feature_slug
);

DELETE FROM missions
WHERE status = 'scheduled'
  AND field_id IS NOT NULL
  AND id NOT IN (
    SELECT MAX(id) FROM missions WHERE status = 'scheduled' AND field_id IS NOT NULL GROUP BY field_id, purpose
  );

DELETE FROM herd_moves
WHERE status IN ('planned', 'authorised', 'flying')
  AND id NOT IN (
    SELECT MAX(id) FROM herd_moves WHERE status IN ('planned', 'authorised', 'flying') GROUP BY herd_id
  );

-- 2. Partial & composite unique indexes preventing check-then-insert races.
CREATE UNIQUE INDEX IF NOT EXISTS farm_capabilities_farm_slug_unique
  ON farm_capabilities (farm_id, feature_slug);

CREATE UNIQUE INDEX IF NOT EXISTS missions_field_purpose_scheduled_unique
  ON missions (field_id, purpose)
  WHERE status = 'scheduled' AND field_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS herd_moves_herd_live_unique
  ON herd_moves (herd_id)
  WHERE status IN ('planned', 'authorised', 'flying');

-- 3. Drop remaining double-prefixed duplicate unique indexes.
DROP INDEX IF EXISTS treatment_maps_treatment_maps_uuid_unique;
DROP INDEX IF EXISTS farm_capabilities_farm_capabilities_uuid_unique;
