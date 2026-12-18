import { db } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { log } from '@stacksjs/logging'

let applied = false

/**
 * Configure SQLite runtime safety and concurrency PRAGMAs once per process.
 *
 * Production runs both `main` (web + scheduler) and `api` against the same
 * SQLite file, so WAL mode + busy_timeout prevent immediate SQLITE_BUSY errors
 * and foreign_keys enforces every REFERENCES / ON DELETE constraint at runtime.
 */
export async function ensureSqlitePragmas(): Promise<void> {
  if (applied)
    return
  const dialect = String(env.DB_CONNECTION || 'sqlite').toLowerCase()
  if (dialect !== 'sqlite') {
    applied = true
    return
  }

  applied = true
  try {
    await db.unsafe('PRAGMA foreign_keys = ON').execute()
    await db.unsafe('PRAGMA journal_mode = WAL').execute()
    await db.unsafe('PRAGMA busy_timeout = 5000').execute()
    await db.unsafe('PRAGMA synchronous = NORMAL').execute()
    await db.unsafe('PRAGMA secure_delete = ON').execute()
  }
  catch (error) {
    applied = false
    log.warn(`SQLite pragma initialization skipped: ${error instanceof Error ? error.message : String(error)}`)
  }
}
