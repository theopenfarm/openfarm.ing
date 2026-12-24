import { Database, constants as sqliteConstants } from 'bun:sqlite'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'

/**
 * Where the deploy writes its pre-deploy snapshots: a `backups` folder beside
 * the database (config/cloud.ts, before migrations run). Routine backups are
 * the framework's own `db:backup`, checked with `db:restore-test`.
 */
export function preDeployBackupDir(): string {
  return join(dirname(resolve(process.env.DB_DATABASE_PATH || 'database/stacks.sqlite')), 'backups')
}

export interface BackupVerificationReceipt {
  ok: boolean
  backupFile: string | null
  sha256Match: boolean
  sqliteIntegrity: string
  foreignKeyViolations?: number
  verifiedAt: string
  error?: string
}

function sha256FileChunkedSync(filePath: string): string {
  const hash = createHash('sha256')
  const buf = Buffer.allocUnsafe(64 * 1024)
  const fd = openSync(filePath, 'r')
  try {
    while (true) {
      const bytesRead = readSync(fd, buf, 0, buf.length, null)
      if (bytesRead <= 0)
        break
      hash.update(buf.subarray(0, bytesRead))
    }
  }
  finally {
    closeSync(fd)
  }
  return hash.digest('hex')
}

/** Verify the newest `pre-deploy-*.sqlite` snapshot against its `.sha256` sidecar and SQLite's own checks. */
export function verifyLatestPreDeployBackup(backupDir = preDeployBackupDir()): BackupVerificationReceipt {
  const verifiedAt = new Date().toISOString()
  if (!existsSync(backupDir)) {
    return { ok: false, backupFile: null, sha256Match: false, sqliteIntegrity: 'missing', verifiedAt, error: 'Backup directory does not exist.' }
  }

  const candidates = readdirSync(backupDir).filter(name => name.startsWith('pre-deploy-') && name.endsWith('.sqlite'))

  const entries = candidates
    .map((name) => {
      const fullPath = join(backupDir, name)
      let mtimeMs = 0
      try {
        mtimeMs = statSync(fullPath).mtimeMs
      }
      catch {
        // Pruned since the listing: it sorts last, and is refused if it is all there is.
      }
      return {
        name,
        fullPath,
        mtimeMs,
        hasSha: existsSync(`${fullPath}.sha256`),
      }
    })
    .sort((a, b) => {
      // Strictly inspect the newest backup first (never silently fall back to an older backup if the latest lacks .sha256).
      if (b.mtimeMs !== a.mtimeMs)
        return b.mtimeMs - a.mtimeMs
      return b.name.localeCompare(a.name)
    })

  const latest = entries[0]
  if (!latest) {
    return { ok: false, backupFile: null, sha256Match: false, sqliteIntegrity: 'missing', verifiedAt, error: 'No pre-deploy snapshots found.' }
  }

  const fullPath = latest.fullPath
  const shaPath = `${fullPath}.sha256`
  if (!existsSync(shaPath)) {
    return {
      ok: false,
      backupFile: fullPath,
      sha256Match: false,
      sqliteIntegrity: 'unchecked',
      verifiedAt,
      error: `Latest backup ${latest.name} is missing its .sha256 sidecar checksum.`,
    }
  }

  let sha256Match = false
  const expected = readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0] || ''
  const actual = sha256FileChunkedSync(fullPath)
  sha256Match = expected.length === 64 && expected === actual

  let sqliteIntegrity = 'error'
  let foreignKeyViolations = 0
  try {
    // Open with immutable=1 URI so WAL-mode snapshots verify cleanly on read-only media without creating -shm/-wal files.
    // SQLITE_OPEN_URI is passed explicitly: the SQLite Bun bundles on Linux does not parse URI filenames by default and
    // would otherwise look for a file literally named `file:...?immutable=1`.
    const uriPath = `file:${encodeURI(fullPath).replace(/#/g, '%23').replace(/\?/g, '%3F')}?immutable=1`
    const db = new Database(uriPath, sqliteConstants.SQLITE_OPEN_READONLY | sqliteConstants.SQLITE_OPEN_URI)
    try {
      const rows = db.query('PRAGMA integrity_check;').all() as Array<Record<string, string>>
      const values = rows.map(r => Object.values(r)[0] ?? 'unknown')
      sqliteIntegrity = values.length === 1 && values[0] === 'ok' ? 'ok' : (values.join('; ') || 'unknown')
      const fkRows = db.query('PRAGMA foreign_key_check;').all() as unknown[]
      foreignKeyViolations = Array.isArray(fkRows) ? fkRows.length : 0
    }
    finally {
      db.close()
    }
  }
  catch (err) {
    return {
      ok: false,
      backupFile: fullPath,
      sha256Match,
      sqliteIntegrity: 'corrupt',
      verifiedAt,
      error: err instanceof Error ? err.message : 'Failed to open backup',
    }
  }

  const ok = sha256Match && sqliteIntegrity === 'ok' && foreignKeyViolations === 0
  return {
    ok,
    backupFile: fullPath,
    sha256Match,
    sqliteIntegrity,
    foreignKeyViolations,
    verifiedAt,
    ...(foreignKeyViolations > 0 ? { error: `PRAGMA foreign_key_check found ${foreignKeyViolations} violation(s).` } : {}),
  }
}

/**
 * `./buddy db:verify-snapshot`
 *
 * Verifies the newest pre-deploy snapshot's SHA-256 sidecar checksum and runs
 * read-only `PRAGMA integrity_check` and `foreign_key_check` on it.
 */
export default defineCommand({
  name: 'db:verify-snapshot',
  description: 'Verify the newest pre-deploy SQLite snapshot: SHA-256 checksum, integrity and foreign keys',
  async handle() {
    const receipt = verifyLatestPreDeployBackup()
    if (receipt.ok) {
      log.success(`Backup verified OK: ${receipt.backupFile} (SHA-256 matched, PRAGMA integrity_check=ok)`)
    }
    else {
      log.error(`Backup verification FAILED: ${receipt.error ?? `sha256Match=${receipt.sha256Match}, integrity=${receipt.sqliteIntegrity}`}`)
      process.exitCode = 1
    }
    await log.flush()
  },
})
