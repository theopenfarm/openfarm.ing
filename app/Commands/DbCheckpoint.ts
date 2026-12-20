import { Database } from 'bun:sqlite'
import { existsSync, statSync } from 'node:fs'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { resolveSqliteDbPath } from '../Support/sqlite-kv'

export interface WalCheckpoint {
  dbPath: string
  /** Non-zero when a reader or writer kept the checkpoint from finishing. */
  busy: number
  walBytesBefore: number
  walBytesAfter: number
}

function walBytes(dbPath: string): number {
  return existsSync(`${dbPath}-wal`) ? statSync(`${dbPath}-wal`).size : 0
}

/**
 * Copy the write-ahead log back into the database and truncate it. SQLite does
 * this on its own every thousand pages; a WAL that keeps growing means a long
 * reader is holding it open, and this tells you whether one still is.
 */
export function checkpointWal(dbPath = resolveSqliteDbPath()): WalCheckpoint {
  const walBytesBefore = walBytes(dbPath)
  const db = new Database(dbPath)
  try {
    db.run('PRAGMA busy_timeout = 5000;')
    const result = db.query('PRAGMA wal_checkpoint(TRUNCATE);').get() as { busy?: number } | null
    return { dbPath, busy: Number(result?.busy ?? 0), walBytesBefore, walBytesAfter: walBytes(dbPath) }
  }
  finally {
    db.close()
  }
}

/**
 * `./buddy db:checkpoint`
 *
 * What `db:stats` and the integrity job recommend when the WAL passes 64 MiB.
 */
export default defineCommand({
  name: 'db:checkpoint',
  description: 'Checkpoint the SQLite write-ahead log into the database and truncate it',
  async handle() {
    const dbPath = resolveSqliteDbPath()
    if (dbPath === ':memory:' || !existsSync(dbPath)) {
      log.error(`[db:checkpoint] No SQLite database at ${dbPath}.`)
      process.exitCode = 1
      await log.flush()
      return
    }
    const result = checkpointWal(dbPath)
    const kib = (bytes: number) => `${(bytes / 1024).toFixed(1)} KiB`
    if (result.busy !== 0) {
      log.error(`[db:checkpoint] ${dbPath}: another connection kept the checkpoint from finishing; the WAL is ${kib(result.walBytesAfter)}. Find the long-running reader and try again.`)
      process.exitCode = 1
    }
    else {
      log.success(`[db:checkpoint] ${dbPath}: WAL ${kib(result.walBytesBefore)} -> ${kib(result.walBytesAfter)}`)
    }
    await log.flush()
  },
})
