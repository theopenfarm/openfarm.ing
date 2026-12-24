import { afterAll, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { BUDDY, runProjectProcess } from '../support/processes'

/**
 * The backup commands this app documents, run through buddy as an operator
 * would. The app once registered its own `db:backup`, which never ran because
 * buddy prefers its built-in of the same name; these tests run the commands by
 * name, so they test whatever an operator actually gets.
 */
const root = mkdtempSync(join(tmpdir(), 'open-farming-db-backup-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

async function buddy(args: string[], env: Record<string, string>): Promise<{ exitCode: number, output: string }> {
  const result = await runProjectProcess(`buddy ${args.join(' ')}`, [BUDDY, ...args], {
    // An operator's shell: no test runner environment, which would point the
    // ops store at memory, and no dedicated ops database.
    env: { ...process.env, APP_ENV: 'local', NODE_ENV: 'development', BUN_ENV: '', OPENFARM_OPS_DB_PATH: '', ...env },
    expectExit: null,
    timeoutMs: 120_000,
  })
  return { exitCode: result.exitCode, output: `${result.stdout}${result.stderr}` }
}

function liveDatabase(name: string): { path: string, db: Database } {
  const path = join(root, name, 'stacks.sqlite')
  mkdirSync(join(root, name), { recursive: true })
  const db = new Database(path)
  db.run('PRAGMA journal_mode = WAL')
  db.run('PRAGMA wal_autocheckpoint = 0')
  db.run('CREATE TABLE harvest (id INTEGER PRIMARY KEY, crop TEXT NOT NULL)')
  return { path, db }
}

function flipLastByte(file: string): void {
  const bytes = readFileSync(file)
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xFF
  writeFileSync(file, bytes)
}

test('db:backup dumps the configured database, and db:restore-test catches a changed dump', async () => {
  const { path, db } = liveDatabase('routine')
  const backupDir = join(root, 'routine', 'dumps')
  const env = { DB_DATABASE_PATH: path, DB_BACKUP_DIR: backupDir }
  for (const crop of ['wheat', 'barley', 'oats']) {
    // Written through a connection that stays open, so the row is still in the WAL.
    db.run('INSERT INTO harvest (crop) VALUES (?)', [crop])
    const run = await buddy(['db:backup', '--retain', '2'], env)
    expect(run.exitCode, run.output).toBe(0)
    Bun.sleepSync(5)
  }
  db.close()

  const dumps = readdirSync(backupDir).filter(name => name.endsWith('.sqlite')).sort()
  expect(dumps).toHaveLength(2)
  const newest = new Database(join(backupDir, dumps.at(-1)!), { readonly: true })
  expect((newest.query('SELECT crop FROM harvest ORDER BY id').all() as { crop: string }[]).map(row => row.crop)).toEqual(['wheat', 'barley', 'oats'])
  newest.close()

  const restored = await buddy(['db:restore-test'], env)
  expect(restored.exitCode, restored.output).toBe(0)
  flipLastByte(join(backupDir, dumps.at(-1)!))
  const tampered = await buddy(['db:restore-test'], env)
  expect(tampered.exitCode).toBe(1)
  expect(tampered.output).toContain('does not match the checksum')
}, 240_000)

test('db:verify-snapshot checks the deploy\'s newest pre-deploy snapshot', async () => {
  const { path, db } = liveDatabase('deploy')
  db.run('INSERT INTO harvest (crop) VALUES (\'rye\')')
  const backups = join(root, 'deploy', 'backups')
  mkdirSync(backups)
  // As the deploy writes it: a consistent copy beside the database, and a
  // `sha256sum`-style sidecar.
  const snapshot = join(backups, 'pre-deploy-20261220T020000Z.sqlite')
  db.run(`VACUUM INTO '${snapshot}'`)
  db.close()
  writeFileSync(`${snapshot}.sha256`, `${createHash('sha256').update(readFileSync(snapshot)).digest('hex')}  ${snapshot}\n`)

  const verified = await buddy(['db:verify-snapshot'], { DB_DATABASE_PATH: path })
  expect(verified.exitCode, verified.output).toBe(0)
  expect(verified.output).toContain('pre-deploy-20261220T020000Z.sqlite')

  flipLastByte(snapshot)
  const tampered = await buddy(['db:verify-snapshot'], { DB_DATABASE_PATH: path })
  expect(tampered.exitCode).toBe(1)

  const missing = await buddy(['db:verify-snapshot'], { DB_DATABASE_PATH: join(root, 'nowhere', 'stacks.sqlite') })
  expect(missing.exitCode).toBe(1)
}, 240_000)

test('db:checkpoint folds a grown write-ahead log back into the database', async () => {
  const { path, db } = liveDatabase('wal')
  db.transaction(() => {
    for (let i = 0; i < 2000; i++)
      db.run('INSERT INTO harvest (crop) VALUES (?)', [`crop ${i}`.padEnd(200, '.')])
  })()
  db.close()
  // Closing the last connection checkpoints on its own; reopen to leave a WAL behind.
  const writer = liveDatabaseWriter(path)
  expect(statSync(`${path}-wal`).size).toBeGreaterThan(0)

  const run = await buddy(['db:checkpoint'], { DB_DATABASE_PATH: path })
  expect(run.exitCode, run.output).toBe(0)
  expect(statSync(`${path}-wal`).size).toBe(0)
  writer.close()

  const absent = await buddy(['db:checkpoint'], { DB_DATABASE_PATH: join(root, 'nowhere', 'stacks.sqlite') })
  expect(absent.exitCode).toBe(1)
}, 240_000)

/** An open connection with uncheckpointed writes, as a running server holds one. */
function liveDatabaseWriter(path: string): Database {
  const db = new Database(path)
  db.run('PRAGMA wal_autocheckpoint = 0')
  db.transaction(() => {
    for (let i = 0; i < 500; i++)
      db.run('INSERT INTO harvest (crop) VALUES (?)', [`late ${i}`.padEnd(200, '.')])
  })()
  return db
}
