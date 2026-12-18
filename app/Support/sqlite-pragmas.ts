import { db } from '@stacksjs/database'

/**
 * Ensures SQLite enforces foreign key constraints, uses WAL concurrency,
 * and waits up to 5 seconds on write locks instead of throwing SQLITE_BUSY.
 *
 * Uses a shared in-flight Promise (no premature `applied = true` flag) so
 * concurrent callers wait until PRAGMAs finish, and resets on failure.
 */
const appliedHandles = new WeakSet<object>()
const inFlightHandles = new WeakMap<object, Promise<void>>()

export async function ensureSqliteSafetyPragmas(): Promise<void> {
  const handle = db as unknown as { unsafe?: (sql: string) => Promise<unknown> }
  if (!handle || typeof handle !== 'object')
    return
  if (appliedHandles.has(handle))
    return
  const existing = inFlightHandles.get(handle)
  if (existing) {
    await existing
    return
  }

  const runPromise = (async () => {
    const raw = handle.unsafe
    if (typeof raw !== 'function')
      return
    await raw('PRAGMA foreign_keys = ON;')
    await raw('PRAGMA busy_timeout = 5000;')
    await raw('PRAGMA journal_mode = WAL;')
    await raw('PRAGMA synchronous = NORMAL;')
    appliedHandles.add(handle)
  })()

  inFlightHandles.set(handle, runPromise)
  try {
    await runPromise
  }
  finally {
    inFlightHandles.delete(handle)
  }
}

export { ensureSqliteSafetyPragmas as ensureSqlitePragmas }

export function resetSqliteSafetyPragmasForTest(): void {
  const handle = db as unknown as object
  if (handle && typeof handle === 'object') {
    appliedHandles.delete(handle)
    inFlightHandles.delete(handle)
  }
}
