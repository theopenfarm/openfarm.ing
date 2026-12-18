-- Never discard security settings to establish uniqueness. The forward
-- migrations after 181 mark additional versions in place before adding
-- partial indexes, including on installations that already recorded 171.
-- Capability scope indexes are installed by 173/174 before 179 retires
-- the former holding-wide constraint.
DROP INDEX IF EXISTS idx_farm_capabilities_farm_feature_unique;
