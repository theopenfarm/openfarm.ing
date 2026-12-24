import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { db as orm, isInTransaction } from '@stacksjs/database'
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
 *
 * The store has a connection of its own, on the same file as the ORM's. Inside
 * a `db.transaction()` it works on that transaction's connection instead: see
 * `joinedDb()`.
 */

/** Also made by a migration; repeated here so a store in memory or in a fresh file has it. */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS operational_kv_store (
    namespace TEXT NOT NULL,
    item_key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    expires_at_ms INTEGER,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (namespace, item_key)
  );
  CREATE INDEX IF NOT EXISTS idx_operational_kv_store_exp ON operational_kv_store(expires_at_ms);
`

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

// Historical buckets are governed by the record-level sweep, including
// deployments that still have expiring buckets from an older writer.
const retained = new Set(['holding_ai_act_ledger', 'fleet:blackbox', 'phi_rei_lockouts', 'tamg_vet_withdrawals'])

/** Closing is tidying up: a failure is logged and never replaces the error being handled. */
function closeQuietly(db: Database): void {
  try {
    db.close()
  }
  catch (err) {
    log.warn(`[sqlite-kv] could not close the store: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function getDb(): Database | null {
  if (activeDb && initialized)
    return activeDb
  let conn: Database | null = null
  try {
    const dbPath = resolveSqliteDbPath()
    if (dbPath !== ':memory:') {
      const parent = dirname(dbPath)
      if (!existsSync(parent))
        mkdirSync(parent, { recursive: true })
    }
    conn = new Database(dbPath, { create: true })
    conn.run('PRAGMA busy_timeout = 5000;')
    conn.run('PRAGMA journal_mode = WAL;')
    conn.run('PRAGMA synchronous = NORMAL;')
    conn.run('PRAGMA foreign_keys = ON;')
    conn.run('PRAGMA secure_delete = ON;')
    conn.run(SCHEMA)
    for (const namespace of retained)
      conn.query('UPDATE operational_kv_store SET expires_at_ms = NULL WHERE namespace = ? AND expires_at_ms IS NOT NULL').run(namespace)
    activeDb = conn
    initialized = true
    return activeDb
  }
  catch (err) {
    if (conn) {
      closeQuietly(conn)
    }
    log.warn(`[sqlite-kv] initialization failed: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** One name for a database file, so `/tmp/db` and `/private/tmp/db` are the same file. */
function sameFile(a: string, b: string): boolean {
  if (a === b)
    return true
  const real = (path: string) => {
    try {
      return join(realpathSync(dirname(resolve(path))), basename(path))
    }
    catch {
      return resolve(path)
    }
  }
  return real(a) === real(b)
}

/**
 * The connection of the `db.transaction()` this call is part of, when it is on
 * the store's own file.
 *
 * SQLite lets one connection write at a time. A write on the store's own
 * connection would wait for the lock the caller's transaction holds, which
 * cannot be released while this call waits for it: the server stood still for
 * the whole busy timeout and the write then failed. On the transaction's
 * connection it needs no lock, and it commits or rolls back with the rows it
 * belongs to.
 *
 * Only the caller's own transaction counts. One another request has open is
 * not joined, because its rollback would take this write with it.
 */
function joinedDb(): Database | null {
  if (!isInTransaction())
    return null
  let handle: Database | undefined
  // A nested transaction is a savepoint and answers in place; its builder is
  // the only one that names the connection. Work the transaction started and
  // did not wait for is refused once it has ended, and uses the store's own.
  try {
    const answer = orm.transaction((tx: unknown) => {
      handle = (tx as { sql?: { _wrapper?: { database?: Database } } }).sql?._wrapper?.database
    }) as unknown
    if (answer instanceof Promise)
      answer.catch(() => {})
  }
  catch {
    return null
  }
  if (!handle?.inTransaction || !sameFile(handle.filename, resolveSqliteDbPath()))
    return null
  // Opening the store's own connection makes the table, and has not happened yet.
  if (!initialized)
    handle.run(SCHEMA)
  return handle
}

/** The connection to read and write the store on: the caller's transaction, or its own. */
function storeDb(): Database | null {
  return joinedDb() ?? getDb()
}

/** Run `work` whole or not at all: a savepoint inside a transaction, else one that takes the write lock first. */
function atomically<T>(db: Database, work: () => T): T {
  return db.transaction(work).immediate()
}

// Initialise before opening a write transaction on the same SQLite file.
export function requireOperationalStore(): void {
  if (!storeDb())
    throw new Error('Operational records unavailable.')
}

export function configureOperationalStorePath(dbPath: string | null): void {
  if (activeDb)
    closeQuietly(activeDb)
  activeDb = null
  initialized = false
  configuredPath = dbPath
}

export function opsKvGet<T = unknown>(namespace: string, key: string, nowMs = Date.now(), strict = false): T | null {
  const db = storeDb()
  if (!db && strict)
    throw new Error('Operational ledger unavailable.')
  if (!db)
    return null
  const row = db
    .query('SELECT value_json, expires_at_ms FROM operational_kv_store WHERE namespace = ? AND item_key = ?')
    .get(namespace, key) as { value_json: string, expires_at_ms: number | null } | null
  if (!row)
    return null
  if (row.expires_at_ms !== null && row.expires_at_ms <= nowMs)
    return null
  if (strict) {
    const value = JSON.parse(row.value_json)
    if (value == null)
      throw new Error('Invalid ledger entry.')
    return value
  }
  try {
    return JSON.parse(row.value_json) as T
  }
  catch {
    return null
  }
}

export function opsKvSetIfAbsent<T = unknown>(
  namespace: string,
  key: string,
  value: T,
  ttlSeconds?: number | null,
  nowMs = Date.now(),
): boolean {
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for write (${namespace}:${key})`)
  if (ttlSeconds !== undefined && ttlSeconds !== null && (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0))
    throw new RangeError('ttlSeconds must be a positive finite number or null')
  const exp = ttlSeconds && ttlSeconds > 0 ? nowMs + ttlSeconds * 1000 : null
  return atomically(db, () => {
    db.query('DELETE FROM operational_kv_store WHERE namespace = ? AND item_key = ? AND expires_at_ms IS NOT NULL AND expires_at_ms <= ?')
      .run(namespace, key, nowMs)
    const res = db.query(`
      INSERT OR IGNORE INTO operational_kv_store (namespace, item_key, value_json, expires_at_ms, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(namespace, key, JSON.stringify(value), exp, new Date(nowMs).toISOString()) as { changes?: number }
    return Number(res?.changes ?? 0) > 0
  })
}

export function opsKvTake<T = unknown>(namespace: string, key: string, nowMs = Date.now()): T | null {
  const db = storeDb()
  if (!db)
    return null
  return atomically(db, () => {
    const row = db
      .query('SELECT value_json, expires_at_ms FROM operational_kv_store WHERE namespace = ? AND item_key = ?')
      .get(namespace, key) as { value_json: string, expires_at_ms: number | null } | null
    if (row) {
      db.query('DELETE FROM operational_kv_store WHERE namespace = ? AND item_key = ?').run(namespace, key)
    }
    if (!row || (row.expires_at_ms !== null && row.expires_at_ms <= nowMs))
      return null
    try {
      return JSON.parse(row.value_json) as T
    }
    catch {
      return null
    }
  })
}

export function opsKvUpdate<T = unknown, R = T>(
  namespace: string,
  key: string,
  updater: (current: T | null, currentExpiresAtMs: number | null) => { value: T, ttlSeconds?: number | null, preserveExpiry?: boolean, result: R },
  nowMs = Date.now(),
): R {
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for atomic update (${namespace}:${key})`)
  return atomically(db, () => {
    const row = db
      .query('SELECT value_json, expires_at_ms FROM operational_kv_store WHERE namespace = ? AND item_key = ?')
      .get(namespace, key) as { value_json: string, expires_at_ms: number | null } | null
    let current: T | null = null
    let currentExp: number | null = null
    if (row && (row.expires_at_ms === null || row.expires_at_ms > nowMs)) {
      currentExp = row.expires_at_ms ?? null
      // Never overwrite damaged evidence with a fresh empty state.
      current = JSON.parse(row.value_json) as T
      if (current == null)
        throw new Error('Invalid operational record.')
    }
    const next = updater(current, currentExp)
    let exp: number | null
    if (next.preserveExpiry && currentExp !== null) {
      exp = currentExp
    }
    else if (next.ttlSeconds !== undefined && next.ttlSeconds !== null) {
      if (!Number.isFinite(next.ttlSeconds) || next.ttlSeconds <= 0)
        throw new RangeError('ttlSeconds must be a positive finite number or null')
      exp = nowMs + next.ttlSeconds * 1000
    }
    else {
      exp = null
    }
    db.query(`
      INSERT INTO operational_kv_store (namespace, item_key, value_json, expires_at_ms, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(namespace, item_key) DO UPDATE SET
        value_json = excluded.value_json,
        expires_at_ms = excluded.expires_at_ms,
        updated_at = excluded.updated_at
    `).run(namespace, key, JSON.stringify(next.value), exp, new Date(nowMs).toISOString())
    return next.result
  })
}

export function opsKvSet<T = unknown>(
  namespace: string,
  key: string,
  value: T,
  ttlSeconds?: number | null,
  nowMs = Date.now(),
): void {
  const db = storeDb()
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
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for delete (${namespace}:${key})`)
  const res = db.query('DELETE FROM operational_kv_store WHERE namespace = ? AND item_key = ?').run(namespace, key) as { changes?: number }
  return Number(res?.changes ?? 0) > 0
}

/**
 * The first key after every key that starts with `prefix`, under SQLite's
 * binary collation: the prefix with its last character raised by one.
 */
export function keyPrefixUpperBound(prefix: string): string {
  if (!prefix)
    throw new Error('A key prefix cannot be empty.')
  const last = prefix.codePointAt(prefix.length - 1)!
  if (last >= 0xD800 && last <= 0xDFFF)
    throw new Error('A key prefix must end in a whole character.')
  if (last >= 0x10FFFF)
    throw new Error('A key prefix cannot end in the last character.')
  return prefix.slice(0, -1) + String.fromCodePoint(last + 1)
}

export function opsKvList<T = unknown>(
  namespace: string,
  nowMs = Date.now(),
  strict = false,
  keyPrefix?: string,
  /** Only rows whose stored JSON has (or lacks) this exact text, so the rest need not be parsed. */
  text: { has?: string, lacks?: string } = {},
): Array<{ key: string, value: T, updatedAt: string, expiresAtMs: number | null }> {
  const db = storeDb()
  if (!db && strict)
    throw new Error('Operational ledger unavailable.')
  if (!db)
    return []
  // Read-only query: filter expired rows (and optional tenant key prefix) in SQL rather than scanning all tenants in JS.
  // A prefix is read as the key range [prefix, prefix with its last character
  // raised by one), which the (namespace, item_key) primary key serves, where a
  // substr() comparison would read every row in the namespace.
  const wheres = ['namespace = ?', '(expires_at_ms IS NULL OR expires_at_ms > ?)']
  const values: (string | number)[] = [namespace, nowMs]
  if (keyPrefix) {
    wheres.push('item_key >= ?', 'item_key < ?')
    values.push(keyPrefix, keyPrefixUpperBound(keyPrefix))
  }
  if (text.has) {
    wheres.push('instr(value_json, ?) > 0')
    values.push(text.has)
  }
  if (text.lacks) {
    wheres.push('instr(value_json, ?) = 0')
    values.push(text.lacks)
  }
  const rows = db
    .query(`SELECT item_key, value_json, updated_at, expires_at_ms FROM operational_kv_store WHERE ${wheres.join(' AND ')} ORDER BY updated_at DESC`)
    .all(...values) as Array<{ item_key: string, value_json: string, updated_at: string, expires_at_ms: number | null }>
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
    catch (error) {
      if (strict)
        throw error
    }
  }
  return out
}

/**
 * Every row of a namespace, expired or not, as stored. For erasure, which has
 * to reach a row the sweep has not purged yet as surely as a live one.
 * Throws when the store is unavailable rather than answering "nothing".
 */
export function opsKvRows(namespace: string): Array<{ key: string, valueJson: string, expiresAtMs: number | null }> {
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for ${namespace}`)
  const rows = db.query('SELECT item_key, value_json, expires_at_ms FROM operational_kv_store WHERE namespace = ? ORDER BY item_key')
    .all(namespace) as Array<{ item_key: string, value_json: string, expires_at_ms: number | null }>
  return rows.map(row => ({ key: row.item_key, valueJson: row.value_json, expiresAtMs: row.expires_at_ms ?? null }))
}

/** Delete these keys from a namespace; answers how many rows went. */
export function opsKvDeleteKeys(namespace: string, keys: readonly string[]): number {
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for delete (${namespace})`)
  const statement = db.query('DELETE FROM operational_kv_store WHERE namespace = ? AND item_key = ?')
  let deleted = 0
  for (const key of keys)
    deleted += Number((statement.run(namespace, key) as { changes?: number })?.changes ?? 0)
  return deleted
}

/** A row as it was, for putting it back. */
export interface OpsKvRowImage {
  namespace: string
  key: string
  valueJson: string
  expiresAtMs: number | null
}

/**
 * Put rows back as they were: a deleted row is inserted again unless the key
 * has been written since, and an edited row gets its old value back.
 */
export function opsKvRestoreRows(images: readonly OpsKvRowImage[], deleted: boolean, nowMs = Date.now()): number {
  const db = storeDb()
  if (!db)
    throw new Error('Operational SQLite store unavailable for restore')
  const updatedAt = new Date(nowMs).toISOString()
  const statement = deleted
    ? db.query('INSERT OR IGNORE INTO operational_kv_store (namespace, item_key, value_json, expires_at_ms, updated_at) VALUES (?, ?, ?, ?, ?)')
    : db.query('UPDATE operational_kv_store SET value_json = ?, expires_at_ms = ?, updated_at = ? WHERE namespace = ? AND item_key = ?')
  let restored = 0
  for (const image of images) {
    const res = (deleted
      ? statement.run(image.namespace, image.key, image.valueJson, image.expiresAtMs, updatedAt)
      : statement.run(image.valueJson, image.expiresAtMs, updatedAt, image.namespace, image.key)) as { changes?: number }
    restored += Number(res?.changes ?? 0)
  }
  return restored
}

/** Overwrite a row's value and keep its expiry, for erasure that edits a shared row. */
export function opsKvReplaceValue(namespace: string, key: string, value: unknown, nowMs = Date.now()): boolean {
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable for update (${namespace}:${key})`)
  const res = db.query('UPDATE operational_kv_store SET value_json = ?, updated_at = ? WHERE namespace = ? AND item_key = ?')
    .run(JSON.stringify(value), new Date(nowMs).toISOString(), namespace, key) as { changes?: number }
  return Number(res?.changes ?? 0) > 0
}

export function opsKvCount(namespace?: string, nowMs = Date.now()): number {
  const db = storeDb()
  if (!db)
    return 0
  const row = (namespace
    ? db.query('SELECT COUNT(*) as total FROM operational_kv_store WHERE namespace = ? AND (expires_at_ms IS NULL OR expires_at_ms > ?)').get(namespace, nowMs)
    : db.query('SELECT COUNT(*) as total FROM operational_kv_store WHERE expires_at_ms IS NULL OR expires_at_ms > ?').get(nowMs)) as { total?: number } | null
  return Number(row?.total ?? 0)
}

export function opsKvPing(nowMs = Date.now()): number {
  const db = storeDb()
  if (!db)
    throw new Error(`Operational SQLite store unavailable at ${resolveSqliteDbPath()}`)
  const row = db
    .query('SELECT COUNT(*) as total FROM operational_kv_store WHERE expires_at_ms IS NULL OR expires_at_ms > ?')
    .get(nowMs) as { total?: number } | null
  return Number(row?.total ?? 0)
}

export function opsKvPurgeExpired(nowMs = Date.now()): number {
  const db = storeDb()
  if (!db)
    return 0
  const res = db
    .query('DELETE FROM operational_kv_store WHERE expires_at_ms IS NOT NULL AND expires_at_ms <= ?')
    .run(nowMs) as { changes?: number }
  return Number(res?.changes ?? 0)
}

/** Serialize related synchronous ledger reads and writes across SQLite connections. */
export function opsKvTransaction<T>(work: () => T): T {
  const db = storeDb()
  if (!db)
    throw new Error('Operational ledger unavailable.')
  return atomically(db, work)
}
