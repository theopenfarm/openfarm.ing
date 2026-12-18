-- The model-generated partial and per-field indexes in 173 and 174 now
-- protect both scopes. Retire the older, more restrictive manual index.
DROP INDEX IF EXISTS farm_capabilities_farm_slug_unique;
DROP INDEX IF EXISTS idx_farm_capabilities_farm_feature_field_unique;
