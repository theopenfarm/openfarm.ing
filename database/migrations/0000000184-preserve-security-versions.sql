-- Existing reads select the lowest id per farm. Keep that choice, preserving
-- every other version in its original table, including ids, UUIDs and times.
-- Only touch unmarked rows, so retrying cannot promote a historical version.
-- Buddy runs this migration and its ledger entry in a transaction.

UPDATE perimeter_zones AS version
SET superseded_by_id = current.id
FROM (
  SELECT farm_id, MIN(id) AS id FROM perimeter_zones
  WHERE superseded_by_id IS NULL GROUP BY farm_id HAVING COUNT(*) > 1
) AS current
WHERE version.farm_id = current.farm_id AND version.id <> current.id
  AND version.superseded_by_id IS NULL;

UPDATE security_permits AS version
SET superseded_by_id = current.id
FROM (
  SELECT farm_id, MIN(id) AS id FROM security_permits
  WHERE superseded_by_id IS NULL GROUP BY farm_id HAVING COUNT(*) > 1
) AS current
WHERE version.farm_id = current.farm_id AND version.id <> current.id
  AND version.superseded_by_id IS NULL;

-- Apply the model-generated indexes in the same transaction as the backfill.
CREATE UNIQUE INDEX IF NOT EXISTS "perimeter_zones_current_farm_unique" ON "perimeter_zones" ("farm_id") WHERE superseded_by_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "security_permits_current_farm_unique" ON "security_permits" ("farm_id") WHERE superseded_by_id IS NULL;

-- Retire the unconditional indexes only after both replacements exist.
DROP INDEX IF EXISTS idx_perimeter_zones_farm_unique;
DROP INDEX IF EXISTS idx_security_permits_farm_unique;
