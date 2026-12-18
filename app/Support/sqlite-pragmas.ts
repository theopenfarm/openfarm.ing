import { db } from '@stacksjs/database'

/**
 * Ensures SQLite enforces foreign key constraints, uses WAL concurrency,
 * and waits up to 5 seconds on write locks instead of throwing SQLITE_BUSY.
 *
 * Uses a shared in-flight Promise (no premature `applied = true` flag) so
 * concurrent callers wait until PRAGMAs finish, and resets on failure.
 */
let applied = false
let inFlight: Promise<void> | null = null

export async function ensureSqliteSafetyPragmas(): Promise<void> {
  if (applied)
    return
  if (inFlight) {
    await inFlight
    return
  }

  inFlight = (async () => {
    const raw = (db as unknown as { unsafe?: (sql: string) => Promise<unknown> }).unsafe
    if (typeof raw !== 'function') {
      applied = true
      return
    }
    await raw('PRAGMA foreign_keys = ON;')
    await raw('PRAGMA busy_timeout = 5000;')
    await raw('PRAGMA journal_mode = WAL;')
    await raw('PRAGMA synchronous = NORMAL;')
    applied = true
  })()

  try {
    await inFlight
  }
  finally {
    inFlight = null
  }
}

export { ensureSqliteSafetyPragmas as ensureSqlitePragmas }

export function resetSqliteSafetyPragmasForTest(): void {
  applied = false
  inFlight = null
}
