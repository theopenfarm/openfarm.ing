import { db } from '@stacksjs/database'

/**
 * Ensures SQLite enforces foreign key constraints, uses WAL concurrency,
 * and waits up to 5 seconds on write locks instead of throwing SQLITE_BUSY.
 *
 * A transaction that SQLite refuses is run once more. One that reads before it
 * writes is refused at once, busy timeout or not, when another connection has
 * written in between, and the operational store is such a connection: a sign-in
 * that overlapped an alert or an audit entry failed. Our own writes take the
 * lock when they begin (`sqliteWriteOptions()`); the framework's, such as
 * issuing a session, do not. Taking it for them would be worse, because a few
 * hash a password or a recovery code before they write.
 *
 * Uses a shared in-flight Promise (no premature `applied = true` flag) so
 * concurrent callers wait until PRAGMAs finish, and resets on failure.
 */
const appliedHandles = new WeakSet<object>()
const inFlightHandles = new WeakMap<object, Promise<void>>()

export async function ensureSqliteSafetyPragmas(): Promise<void> {
  const handle = db as unknown as { unsafe?: (sql: string) => Promise<unknown>, setTransactionDefaults?: (defaults: object) => void }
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
    // Deleted rows are overwritten, not only unlinked, as in the operational store.
    await raw('PRAGMA secure_delete = ON;')
    handle.setTransactionDefaults?.({ retries: 1 })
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
