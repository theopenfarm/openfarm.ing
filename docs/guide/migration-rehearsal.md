---
description: "How to rehearse the SQLite migrations against a copy of the database before a deploy, with the commands and the checks they run."
---

# Rehearsing a SQLite upgrade

Run a migration rehearsal before shipping any schema change to production, or
before upgrading a long-lived SQLite file that skipped several releases. The
rehearsal copies your live database read-only into an isolated temporary
directory, applies pending migrations, and verifies that existing data, foreign
keys, and idempotency survive intact.

## Running the rehearsal

Run these checks from the project root with dependencies installed and the SQLite CLI available.

```sh
# 1. Rehearse against a live or snapshot SQLite file (read-only copy)
bun tests/fixtures/migration-rehearsal.ts database/stacks.sqlite

# 2. Same rehearsal with optional framework features (commerce, dashboard, CMS, realtime) enabled
bun tests/fixtures/migration-rehearsal.ts database/stacks.sqlite --all-features

# 3. Cold-start rehearsal on an empty database (also run in CI's boot job)
bun tests/fixtures/migration-rehearsal.ts --all-features

# 4. Unit tests for security-table deduplication and partial unique indexes
./buddy test tests/unit/security-migration.test.ts
```

A passing run prints the migration count, table check summary, and exits `0`
(for example: `Verified 186 migrations, 35 application tables, integrity_check=ok, foreign_key_check=0`).
Any column drift, duplicate-key collision, or non-idempotent second boot exits
non-zero with the failing table or index name.

## What the rehearsal verifies

The script uses SQLite's online backup on a read-only source connection. It runs Buddy inside a temporary application directory with a private database path. The optional `--all-features` flag enables the commerce, dashboard, CMS and realtime migrations only in that directory. Omitting the source starts with an empty database.

The rehearsal compares the original columns of every application table, including types, nulls and duplicate counts. It checks the migration ledger, SQLite integrity, foreign keys, sequence counters and schema stability on a second run. On a fresh install Stacks normalizes three newsletter index names on the second boot. The check accepts only those exact renames and requires an identical schema on the third boot. The temporary directory is removed on exit. Keep a separate recoverable backup before a real upgrade.

## Reviewing conflicts

### Duplicate security rows (migration 184)

The app previously selected the lowest security record ID per holding. Migration 184 preserves that behavior without overwriting any existing values. Other rows keep their primary keys, UUIDs and original content. Their new `superseded_by_id` identifies the current row. A partial unique index allows one current row per holding. A current row has a null marker.

```sql
SELECT farm_id, id, superseded_by_id, updated_at
FROM perimeter_zones WHERE superseded_by_id IS NOT NULL ORDER BY farm_id, id;

SELECT farm_id, id, superseded_by_id, sora_expires_at, updated_at
FROM security_permits WHERE superseded_by_id IS NOT NULL ORDER BY farm_id, id;
```

Compare the versions with the holding operator before adopting settings from another version. No automatic merge guesses which permit, privacy masks or control-room destination are valid. Migrate before deploying application code that reads the new columns. If the old destructive migration 171 already ran, recovering previously deleted rows requires a pre-upgrade backup.

### Uniqueness conflicts on older databases (migration 156)

On databases older than migration 156, conflicting capability grants, scheduled flights or live herd moves now stop index creation. Inspect and reconcile duplicates before retrying:

```sql
-- Duplicate active/requested capabilities for the same holding, feature, and field
SELECT farm_id, feature_slug, field_id, COUNT(*) AS rows
FROM farm_capabilities
GROUP BY farm_id, feature_slug, COALESCE(field_id, -1)
HAVING COUNT(*) > 1;

-- Duplicate scheduled flights for the same field and capability
SELECT farm_id, field_id, purpose, COUNT(*) AS rows
FROM missions
WHERE status = 'scheduled'
GROUP BY farm_id, field_id, purpose
HAVING COUNT(*) > 1;
```

Existing databases that already recorded migration 156 do not re-run it.

### Shared ordinal 159 filenames

Two older migrations share ordinal `159` (`0000000159-alter-herd_moves-stockmanship.sql` and `0000000159-create-authorized_presences-table.sql`). Buddy orders them by filename and records each separately. Keep both filenames intact for existing migration ledgers. The rehearsal uses normal migration mode with generation disabled, followed by `migrate:status --require-applied`.
