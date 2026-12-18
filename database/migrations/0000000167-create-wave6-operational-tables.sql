-- Wave 6: Crash-safe SQLite operational key-value & TTL backing store
-- Persists outbound webhooks, delivery receipts, alert routing rules,
-- scoped machine API keys, delegated farm team grants, Kitzrettung
-- volunteer rescue confirmations, Idempotency-Key responses, and job heartbeats.

CREATE TABLE IF NOT EXISTS operational_kv_store (
  namespace TEXT NOT NULL,
  item_key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  expires_at_ms INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (namespace, item_key)
);

CREATE INDEX IF NOT EXISTS idx_operational_kv_store_exp
  ON operational_kv_store(expires_at_ms);

CREATE INDEX IF NOT EXISTS idx_operational_kv_store_ns_updated
  ON operational_kv_store(namespace, updated_at DESC);
