---
description: "How to rehearse the SQLite migrations against a copy of the database before a deploy, with the commands and the checks they run."
---

# Rehearsing a SQLite upgrade

Run these checks from the project root with dependencies installed and the SQLite CLI available.

```sh
bun tests/fixtures/migration-rehearsal.ts database/stacks.sqlite
bun tests/fixtures/migration-rehearsal.ts database/stacks.sqlite --all-features
bun tests/fixtures/migration-rehearsal.ts --all-features
./buddy test tests/unit/security-migration.test.ts
```

The script uses SQLite's online backup on a read-only source connection. It runs Buddy inside a temporary application directory with a private database path. The optional flag enables the commerce, dashboard, CMS and realtime migrations only in that directory. Omitting the source starts with an empty database.

The rehearsal compares the original columns of every application table, including types, nulls and duplicate counts. It checks the migration ledger, SQLite integrity, foreign keys, sequence counters and schema stability on a second run. On a fresh install Stacks normalizes three newsletter index names on the second boot. The check accepts only those exact renames and requires an identical schema on the third boot. The temporary directory is removed on exit. Keep a separate recoverable backup before a real upgrade.

## Reviewing conflicts

The app previously selected the lowest security record ID per holding. Migration 184 preserves that behavior without overwriting any existing values. Other rows keep their primary keys, UUIDs and original content. Their new `superseded_by_id` identifies the current row. A partial unique index allows one current row per holding. A current row has a null marker.

```sql
SELECT farm_id, id, superseded_by_id, updated_at
FROM perimeter_zones WHERE superseded_by_id IS NOT NULL ORDER BY farm_id, id;

SELECT farm_id, id, superseded_by_id, sora_expires_at, updated_at
FROM security_permits WHERE superseded_by_id IS NOT NULL ORDER BY farm_id, id;
```

Compare the versions with the holding operator before adopting settings from another version. No automatic merge guesses which permit, privacy masks or control-room destination are valid. Migrate before deploying application code that reads the new columns. If the old destructive 171 already ran, recovering previously deleted rows requires a pre-upgrade backup.

On databases older than migration 156, conflicting capability grants, scheduled flights or live herd moves now stop index creation. Review and reconcile those records before retrying. Existing databases that recorded 156 do not re-run it.

Two older files share ordinal 159. Buddy orders them by filename and records each separately. Keep both filenames for existing ledgers. The rehearsal uses normal migration mode with generation disabled, followed by `migrate:status --require-applied`.
