import { Database } from 'bun:sqlite'
import { existsSync, statSync } from 'node:fs'
import { defineCommand, log } from '@stacksjs/cli'
import { resolveSqliteDbPath } from '../Support/sqlite-kv'

export interface SqliteDbStatsSummary {
  dbPath: string
  dbBytes: number
  walBytes: number
  pageCount: number
  freelistCount: number
  kvNamespaces: Array<{ namespace: string, rows: number }>
  vacuumRecommended: boolean
}

export function inspectSqliteDbStats(dbPath = resolveSqliteDbPath()): SqliteDbStatsSummary {
  const exists = existsSync(dbPath)
  const dbBytes = exists ? statSync(dbPath).size : 0
  const walPath = `${dbPath}-wal`
  const walBytes = existsSync(walPath) ? statSync(walPath).size : 0

  let pageCount = 0
  let freelistCount = 0
  let kvNamespaces: Array<{ namespace: string, rows: number }> = []

  if (exists) {
    const db = new Database(dbPath, { readonly: true })
    try {
      db.run('PRAGMA busy_timeout = 5000;')
      pageCount = Number((db.query('PRAGMA page_count;').get() as { page_count?: number } | null)?.page_count ?? 0)
      freelistCount = Number((db.query('PRAGMA freelist_count;').get() as { freelist_count?: number } | null)?.freelist_count ?? 0)
      // A database that has never stored an operational record has no such table.
      if (db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'operational_kv_store'").get())
        kvNamespaces = db.query('SELECT namespace, COUNT(*) as rows FROM operational_kv_store GROUP BY namespace ORDER BY rows DESC').all() as Array<{ namespace: string, rows: number }>
    }
    finally {
      db.close()
    }
  }

  const vacuumRecommended = walBytes > 64 * 1024 * 1024 || (pageCount > 0 && freelistCount / pageCount > 0.2)
  return { dbPath, dbBytes, walBytes, pageCount, freelistCount, kvNamespaces, vacuumRecommended }
}

export default defineCommand({
  name: 'db:stats',
  description: 'Inspect SQLite database size, WAL bytes, freelist ratio, and operational KV namespace counts',

  async handle() {
    const stats = inspectSqliteDbStats()
    log.info(`[db:stats] ${stats.dbPath}: DB ${(stats.dbBytes / 1024).toFixed(1)} KiB, WAL ${(stats.walBytes / 1024).toFixed(1)} KiB, pages=${stats.pageCount}, freelist=${stats.freelistCount}`)
    for (const ns of stats.kvNamespaces)
      log.info(`[db:stats]   namespace=${ns.namespace} rows=${ns.rows}`)
    if (stats.walBytes > 64 * 1024 * 1024)
      log.warn('[db:stats] The WAL is over 64 MiB: run ./buddy db:checkpoint.')
    if (stats.pageCount > 0 && stats.freelistCount / stats.pageCount > 0.2)
      log.warn('[db:stats] Over a fifth of the database is free pages: run VACUUM in a maintenance window to reclaim them.')
    await log.flush()
  },
})
