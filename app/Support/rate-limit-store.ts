import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { log } from '@stacksjs/logging'
import { useRateLimitStorage } from '@stacksjs/router'
import { resolveSqliteDbPath } from './sqlite-kv'

/**
 * Counts the request limits of routes and actions ("10 per hour") in SQLite, so
 * a restart or a deploy does not hand everyone a fresh budget and the two
 * servers count together. The framework keeps them in each process's memory
 * unless it is given a store.
 *
 * The counters have a file of their own beside the database. Every limited
 * request writes one, and SQLite lets one connection write to a file at a time:
 * in the farms' database that write would wait, and with it the whole server,
 * for whatever transaction is open there. Nor do they belong in its backups.
 *
 * Keys name accounts and network addresses, so only their digest is stored.
 */

type RateLimitStorage = NonNullable<Parameters<typeof useRateLimitStorage>[0]>
interface Counter { count: number, resetTime: number }

const PRUNE_EVERY_MS = 10 * 60_000
/** After a failure, count in memory this long before the file is tried again. */
const RETRY_AFTER_MS = 10_000

/** The same counting in this process: what the framework does without a store. */
class MemoryCounters {
  private readonly counters = new Map<string, Counter>()

  increment(key: string, windowMs: number, now: number): Counter {
    const slot = `${windowMs}:${key}`
    const current = this.counters.get(slot)
    const next = current && current.resetTime > now ? { count: current.count + 1, resetTime: current.resetTime } : { count: 1, resetTime: now + windowMs }
    this.counters.set(slot, next)
    return next
  }

  count(key: string, now: number): number {
    let highest = 0
    for (const [slot, counter] of this.counters) {
      if (slot.endsWith(`:${key}`) && counter.resetTime > now)
        highest = Math.max(highest, counter.count)
    }
    return highest
  }

  prune(now: number): void {
    for (const [slot, counter] of this.counters) {
      if (counter.resetTime <= now)
        this.counters.delete(slot)
    }
  }

  reset(key: string): void {
    for (const slot of this.counters.keys()) {
      if (slot.endsWith(`:${key}`))
        this.counters.delete(slot)
    }
  }
}

export function sqliteRateLimitStorage(path: string, clock: () => number = Date.now): RateLimitStorage & { close: () => void } {
  const memory = new MemoryCounters()
  let db: Database | null = null
  let retryAt = 0
  let prunedAt = 0

  function open(): Database {
    if (db)
      return db
    mkdirSync(dirname(path), { recursive: true })
    const opened = new Database(path, { create: true })
    try {
      // A limit is not worth holding a request up for.
      opened.run('PRAGMA busy_timeout = 100;')
      opened.run('PRAGMA journal_mode = WAL;')
      opened.run('PRAGMA synchronous = NORMAL;')
      opened.run(`CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT NOT NULL,
        window_ms INTEGER NOT NULL,
        count INTEGER NOT NULL,
        reset_at INTEGER NOT NULL,
        PRIMARY KEY (key, window_ms)
      ) WITHOUT ROWID`)
    }
    catch (error) {
      opened.close()
      throw error
    }
    db = opened
    return opened
  }

  /** `work` on the file, or null when it cannot be used now: a broken store never refuses a request. */
  function attempt<T>(now: number, work: (store: Database) => T): T | null {
    if (now < retryAt)
      return null
    try {
      return work(open())
    }
    catch (error) {
      retryAt = now + RETRY_AFTER_MS
      log.warn(`[rate-limits] counted in memory for now, the store failed: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  function prune(now: number): void {
    if (now - prunedAt < PRUNE_EVERY_MS)
      return
    prunedAt = now
    memory.prune(now)
    attempt(now, store => store.query('DELETE FROM rate_limits WHERE reset_at <= ?').run(now))
  }

  const digest = (key: string) => createHash('sha256').update(key).digest('base64url')

  return {
    async increment(key, windowMs) {
      const now = clock()
      prune(now)
      const id = digest(key)
      // One statement, so two processes counting at once lose nothing.
      const counted = attempt(now, store => store.query(`
        INSERT INTO rate_limits (key, window_ms, count, reset_at) VALUES (?1, ?2, 1, ?3 + ?2)
        ON CONFLICT (key, window_ms) DO UPDATE SET
          count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
          reset_at = CASE WHEN reset_at <= ?3 THEN excluded.reset_at ELSE reset_at END
        RETURNING count, reset_at AS resetTime
      `).get(id, windowMs, now) as Counter)
      return counted ?? memory.increment(id, windowMs, now)
    },

    async reset(key) {
      const id = digest(key)
      memory.reset(id)
      attempt(clock(), store => store.query('DELETE FROM rate_limits WHERE key = ?').run(id))
    },

    async getCount(key) {
      const now = clock()
      const id = digest(key)
      const row = attempt(now, store => store.query('SELECT MAX(count) AS count FROM rate_limits WHERE key = ? AND reset_at > ?').get(id, now) as { count: number | null })
      return row ? row.count ?? 0 : memory.count(id, now)
    },

    close() {
      db?.close()
      db = null
    },
  }
}

/** Called by both production entries before they take a request. */
export function keepRateLimitsAcrossRestarts(): void {
  const database = resolveSqliteDbPath()
  useRateLimitStorage(sqliteRateLimitStorage(database === ':memory:' ? database : join(dirname(database), 'rate-limits.sqlite')))
}
