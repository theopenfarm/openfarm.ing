-- An idempotency receipt holds the response of a write (a herd move, a
-- delivery pass) for up to an hour, keyed by a hash of the request, so
-- nothing tied it to the account or holding it answered for: account
-- deletion could not find it, and it stayed until the daily sweep.
-- 0000000214 adds its owner (the account for a signed-in farmer's write,
-- the holding for a device's); deletion finds receipts by them. Receipts
-- from before have neither and expire within the hour.
CREATE INDEX IF NOT EXISTS "operation_receipts_owner_user_id_index" ON "operation_receipts" ("owner_user_id");
CREATE INDEX IF NOT EXISTS "operation_receipts_owner_farm_id_index" ON "operation_receipts" ("owner_farm_id");
