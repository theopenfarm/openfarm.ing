import { ensureSqliteSafetyPragmas } from '../../app/Support/sqlite-pragmas'

// Preloaded into every private-database fixture: its connection is set up the
// way each production process sets up its own (app/Support/runtime-boot.ts).
await ensureSqliteSafetyPragmas()
