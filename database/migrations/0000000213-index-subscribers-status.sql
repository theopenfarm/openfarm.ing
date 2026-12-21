-- The nightly purge of unconfirmed newsletter signups reads subscribers by
-- status. Without an index every run scans the whole table.
CREATE INDEX IF NOT EXISTS "subscribers_status_id_index" ON "subscribers" ("status", "id");
