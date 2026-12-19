import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'

export function resolveBackupPaths(): { dbPath: string, backupDir: string } {
  const explicitPath = process.env.OPENFARM_OPS_DB_PATH || process.env.DB_DATABASE_PATH
  const dbPath = explicitPath || join(process.cwd(), 'database/stacks.sqlite')
  const backupDir = process.env.DB_BACKUP_DIR
    || (explicitPath ? join(dirname(dbPath), 'backups') : join(process.cwd(), 'storage/backups'))
  return { dbPath, backupDir }
}

async function sha256FileStream(filePath: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function pruneOldBackups(backupDir: string, keepCount: number): number {
  const files = readdirSync(backupDir)
    .filter(name => name.startsWith('openfarming-') && name.endsWith('.sqlite'))
    .sort()
    .reverse()
  let removed = 0
  for (const stale of files.slice(Math.max(1, keepCount))) {
    const stalePath = join(backupDir, stale)
    try {
      rmSync(stalePath, { force: true })
      rmSync(`${stalePath}.sha256`, { force: true })
      removed += 1
    }
    catch {}
  }
  return removed
}

/**
 * `./buddy db:backup`
 *
 * Performs a safe online SQLite WAL checkpoint (`PRAGMA wal_checkpoint(TRUNCATE)`),
 * creates a consistent `VACUUM INTO` backup snapshot, writes a streamed SHA-256
 * sidecar checksum receipt, and prunes older snapshots beyond retention.
 */
export default defineCommand({
  name: 'db:backup',
  description: 'Checkpoint SQLite WAL and create a SHA-256 verified hot backup snapshot',
  async handle() {
    try {
      const { dbPath, backupDir } = resolveBackupPaths()
      if (!existsSync(dbPath)) {
        log.error(`SQLite database not found at ${dbPath}.`)
        process.exitCode = 1
        return
      }

      mkdirSync(backupDir, { recursive: true, mode: 0o700 })
      try {
        chmodSync(backupDir, 0o700)
      }
      catch {}
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const filename = `openfarming-${stamp}.sqlite`
      const outPath = join(backupDir, filename)

      // Set umask(0o077) before VACUUM INTO so the newly created SQLite backup is never briefly world-readable (0o644).
      const prevUmask = process.umask(0o077)
      const db = new Database(dbPath)
      try {
        db.run('PRAGMA busy_timeout = 5000;')
        const ckpt = db.query('PRAGMA wal_checkpoint(TRUNCATE);').get() as { busy?: number, log?: number, checkpointed?: number } | null
        if (ckpt && Number(ckpt.busy ?? 0) !== 0)
          log.warn(`[db:backup] WAL checkpoint reported busy=${ckpt.busy} (log=${ckpt.log}, checkpointed=${ckpt.checkpointed}); proceeding with consistent VACUUM INTO snapshot.`)
        const escaped = outPath.replace(/'/g, '\'\'')
        db.run(`VACUUM INTO '${escaped}';`)
      }
      finally {
        db.close()
        process.umask(prevUmask)
      }

      try {
        chmodSync(outPath, 0o600)
      }
      catch {}

      const digest = await sha256FileStream(outPath)
      const checksumPath = `${outPath}.sha256`
      writeFileSync(checksumPath, `${digest}  ${filename}\n`, { encoding: 'utf8', mode: 0o600 })

      const keepCount = Math.max(1, Number(process.env.DB_BACKUP_KEEP ?? 14) || 14)
      const pruned = pruneOldBackups(backupDir, keepCount)

      log.success(`Hot SQLite backup created: ${outPath}`)
      log.info(`SHA-256 checksum saved: ${checksumPath} (${digest.slice(0, 16)}...)${pruned > 0 ? `, pruned ${pruned} old backup(s)` : ''}`)
    }
    catch (error) {
      log.error(`Hot SQLite backup failed: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
