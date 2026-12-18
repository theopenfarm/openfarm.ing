import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { log } from '@stacksjs/logging'

/**
 * Crash-safe SQLite operational KV + TTL backing store for Open Farming.
 *
 * Persists webhooks, delivery receipts, alert routing, scoped machine API
 * keys, farm team grants, Kitzrettung volunteer rescue confirmations,
 * Idempotency-Key responses, and scheduled-job heartbeats across restarts.
 *
 * Uses `database/stacks.sqlite` in normal runs, or an explicit path in
 * restart-survival tests via `configureOperationalStorePath()`.
 */

let configuredPath: string | null = null
let activeDb: Database | null = null
let initialized = false

export function resolveSqliteDbPath(): string {
  if (configuredPath)
    return configuredPath
  if (process.env.OPENFARM_OPS_DB_PATH)
    return process.env.OPENFARM_OPS_DB_PATH
  if (process.env.NODE_ENV === 'test' || process.env.BUN_ENV === 'test')
    return ':memory:'
  if (process.env.DB_DATABASE_PATH)
    return process.env.DB_DATABASE_PATH
  return join(process.cwd(), 'database/stacks.sqlite')
}

export function resolveSqliteWalPath(): string | null {
  const dbPath = resolveSqliteDbPath()
  return dbPath === ':memory:' ? null : `${dbPath}-wal`
}

function getDb(): Database | null {
  if (activeDb && initialized)
    return activeDb
  try {
    const dbPath = resolveSqliteDbPath()
    if (dbPath !== ':memory:') {
      const parent = dirname(dbPath)
      if (!existsSync(parent))
        mkdirSync(parent, { recursive: true })
    }
    activeDb = new Database(dbPath, { create: true })
    activeDb.run('PRAGMA journal_mode = WAL;')
    activeDb.run('PRAGMA synchronous = NORMAL;')
    activeDb.run('PRAGMA foreign_keys = ON;')
    activeDb.run('PRAGMA busy_timeout = 5000;')
    activeDb.run('PRAGMA secure_delete = ON;')
    activeDb.run(`
      CREATE TABLE IF NOT EXISTS operational_kv_store (
        namespace TEXT NOT NULL,
        item_key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        expires_at_ms INTEGER,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (namespace, item_key)
      );
      CREATE INDEX IF NOT EXISTS idx_operational_kv_store_exp ON operational_kv_store(expires_at_ms);
    `)
    initialized = true
    return activeDb
  }
  catch (err) {
    log.warn(`[sqlite-kv] initialization failed: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

export function configureOperationalStorePath(dbPath: string | null): void {
  if (activeDb) {
    try {
      activeDb.close()
    }
    catch {}
  }
  activeDb = null
  initialized = false
  configuredPath = dbPath
}

export function opsKvGet<T = unknown>(namespace: string, key: string, nowMs = Date.now()): T | null {
  const db = getDb()
  if (!db)
    return null
  const row = db
    .query('SELECT value_json, expires_at_ms FROM operational_kv_store WHERE namespace = ? AND item_key = ?')
    .get(namespace, key) as { value_json: string, expires_at_ms: number | null } | null
  if (!row)
    return null
  if (row.expires_at_ms !== null && row.expires_at_ms <= nowMs) {
    db.query('DELETE FROM operational_kv_store WHERE namespace = ? AND item_key = ?').run(namespace, key)
    return null
  }
  try {
    return JSON.parse(row.value_json) as T
  }
  catch {
    return null
  }
}

export function opsKvSet<T = unknown>(
  namespace: string,
  key: string,
  value: T,
  ttlSeconds?: number | null,
  nowMs = Date.now(),
): void {
  const db = getDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for write (${namespace}:${key})`)
  if (ttlSeconds !== undefined && ttlSeconds !== null && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0))
    throw new RangeError('ttlSeconds must be a positive finite number or null')
  const exp = ttlSeconds && ttlSeconds > 0 ? nowMs + ttlSeconds * 1000 : null
  db.query(`
    INSERT INTO operational_kv_store (namespace, item_key, value_json, expires_at_ms, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(namespace, item_key) DO UPDATE SET
      value_json = excluded.value_json,
      expires_at_ms = excluded.expires_at_ms,
      updated_at = excluded.updated_at
  `).run(namespace, key, JSON.stringify(value), exp, new Date(nowMs).toISOString())
}

export function opsKvDelete(namespace: string, key: string): boolean {
  const db = getDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for delete (${namespace}:${key})`)
  const res = db.query('DELETE FROM operational_kv_store WHERE namespace = ? AND item_key = ?').run(namespace, key) as { changes?: number }
  return Number(res?.changes ?? 0) > 0
}

export function opsKvList<T = unknown>(
  namespace: string,
  nowMs = Date.now(),
): Array<{ key: string, value: T, updatedAt: string, expiresAtMs: number | null }> {
  const db = getDb()
  if (!db)
    return []
  // Read-only query: filter expired rows in SQL rather than mutating/locking SQLite on every list read.
  const rows = db
    .query('SELECT item_key, value_json, updated_at, expires_at_ms FROM operational_kv_store WHERE namespace = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?) ORDER BY updated_at DESC')
    .all(namespace, nowMs) as Array<{ item_key: string, value_json: string, updated_at: string, expires_at_ms: number | null }>
  const out: Array<{ key: string, value: T, updatedAt: string, expiresAtMs: number | null }> = []
  for (const row of rows) {
    try {
      out.push({
        key: row.item_key,
        value: JSON.parse(row.value_json) as T,
        updatedAt: row.updated_at,
        expiresAtMs: row.expires_at_ms ?? null,
      })
    }
    catch {}
  }
  return out
}

export function opsKvCount(namespace?: string, nowMs = Date.now()): number {
  const db = getDb()
  if (!db)
    return 0
  const row = (namespace
    ? db.query('SELECT COUNT(*) as total FROM operational_kv_store WHERE namespace = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)').get(namespace, nowMs)
    : db.query('SELECT COUNT(*) as total FROM operational_kv_store WHERE expires_at_ms IS NULL OR expires_at_ms > ?').get(nowMs)) as { total?: number } | null
  return Number(row?.total ?? 0)
}

export function opsKvPing(nowMs = Date.now()): number {
  const db = getDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable at ${resolveSqliteDbPath()}`)
  const row = db
    .query('SELECT COUNT(*) as total FROM operational_kv_store WHERE expires_at_ms IS NULL OR expires_at_ms > ?')
    .get(nowMs) as { total?: number } | null
  return Number(row?.total ?? 0)
}

export function opsKvPurgeExpired(nowMs = Date.now()): number {
  const db = getDb()
  if (!db)
    return 0
  const res = db
    .query('DELETE FROM operational_kv_store WHERE expires_at_ms IS NOT NULL AND expires_at_ms <= ?')
    .run(nowMs) as { changes?: number }
  return Number(res?.changes ?? 0)
}
