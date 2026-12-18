import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineCommand, log } from '@stacksjs/cli'

/**
 * `./buddy db:backup`
 *
 * Performs a safe online SQLite WAL checkpoint (`PRAGMA wal_checkpoint(TRUNCATE)`),
 * creates a consistent `VACUUM INTO` backup snapshot under `storage/backups/`,
 * and writes a SHA-256 sidecar checksum receipt.
 */
export default defineCommand({
  name: 'db:backup',
  description: 'Checkpoint SQLite WAL and create a SHA-256 verified hot backup snapshot',
  async handle() {
    const dbPath = join(process.cwd(), 'database/stacks.sqlite')
    if (!existsSync(dbPath)) {
      log.warn(`SQLite database not found at ${dbPath}.`)
      await log.flush()
      return
    }

    const backupDir = join(process.cwd(), 'storage/backups')
    mkdirSync(backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const outPath = join(backupDir, `openfarming-${stamp}.sqlite`)

    const db = new Database(dbPath)
    try {
      db.run('PRAGMA wal_checkpoint(TRUNCATE);')
      const escaped = outPath.replace(/'/g, '\'\'')
      db.run(`VACUUM INTO '${escaped}';`)
    }
    finally {
      db.close()
    }

    const digest = createHash('sha256').update(readFileSync(outPath)).digest('hex')
    const checksumPath = `${outPath}.sha256`
    writeFileSync(checksumPath, `${digest}  openfarming-${stamp}.sqlite\n`, 'utf8')

    log.success(`Hot SQLite backup created: ${outPath}`)
    log.info(`SHA-256 checksum saved: ${checksumPath} (${digest.slice(0, 16)}...)`)
    await log.flush()
  },
})
