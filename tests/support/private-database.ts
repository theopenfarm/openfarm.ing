import { expect } from 'bun:test'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runBoundedProcess } from '@stacksjs/cli/process'

const ROOT = resolve(import.meta.dir, '../..')
const TEMPLATE_PREFIX = 'open-farming-schema-'
/** A template nobody has used for this long belongs to an old checkout. */
const TEMPLATE_STALE_MS = 7 * 24 * 3_600_000

function testEnv(database: string, extraEnv: Record<string, string> = {}): Record<string, string | undefined> {
  return { ...process.env, ...extraEnv, APP_ENV: 'test', NODE_ENV: 'test', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: database }
}

/**
 * What the migrated schema depends on: every migration, the database config,
 * and the lockfile that pins the framework running them. Any change to these
 * gives a new key and so a freshly migrated template.
 */
async function schemaKey(): Promise<string> {
  const hash = createHash('sha256')
  const migrations = (await readdir(join(ROOT, 'database/migrations'))).sort()
  for (const name of migrations)
    hash.update(`migration:${name}\0`).update(await readFile(join(ROOT, 'database/migrations', name))).update('\0')
  for (const file of ['config/database.ts', 'bun.lock'])
    hash.update(`file:${file}\0`).update(await readFile(join(ROOT, file))).update('\0')
  return hash.digest('hex').slice(0, 24)
}

async function runStep(label: string, directory: string, name: string, args: readonly string[], env: Record<string, string | undefined>) {
  const result = await runBoundedProcess([process.execPath, '--no-install', '--no-env-file', ...args], {
    cwd: ROOT, env, timeoutMs: 60_000, stdoutBytes: 1_048_576, stderrBytes: 262_144, strictUtf8: true, label: `${label} ${name}`,
  })
  await writeFile(join(directory, `${name}.stdout`), result.stdout, { mode: 0o600, flag: 'wx' })
  await writeFile(join(directory, `${name}.stderr`), result.stderr, { mode: 0o600, flag: 'wx' })
  expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
  return result
}

let template: Promise<string> | null = null

/**
 * A database migrated once for the current schema, which each fixture copies
 * instead of running every migration again in its own process.
 *
 * It lives in the temp directory under the schema's key, so every test file
 * and every later run with the same migrations reuses it. Two processes that
 * build it at once each migrate into their own directory and the first rename
 * wins; the other discards its copy.
 */
function migratedTemplate(): Promise<string> {
  template ??= (async () => {
    const final = join(tmpdir(), `${TEMPLATE_PREFIX}${await schemaKey()}`)
    const file = join(final, 'schema.sqlite')
    if (await stat(file).then(() => true, () => false)) {
      // Marks it in use, so no other checkout prunes it as stale.
      const now = new Date()
      await utimes(final, now, now).catch(() => {})
      return file
    }

    const building = await mkdtemp(join(tmpdir(), `${TEMPLATE_PREFIX}build-`))
    try {
      const database = join(building, 'schema.sqlite')
      await runStep('Schema template', building, 'migrate', ['node_modules/@stacksjs/buddy/dist/cli.js', 'migrate'], testEnv(database))
      // Fold the write-ahead log into the file and leave WAL mode, so the
      // file alone is the whole database: a copy is complete, and a fixture
      // can open it read-only, which a WAL file without its -shm refuses.
      // The app's connection puts it back in WAL mode on open, as it does in
      // production.
      const db = new Database(database)
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      db.exec('PRAGMA journal_mode = DELETE')
      db.close()
      await rename(building, final).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY')
          throw error
        await rm(building, { recursive: true, force: true })
      })
    }
    catch (error) {
      console.error('SCHEMA_TEMPLATE_RETAINED', building)
      throw error
    }
    await pruneStaleTemplates(final)
    return file
  })()
  return template
}

async function pruneStaleTemplates(keep: string): Promise<void> {
  const now = Date.now()
  for (const name of await readdir(tmpdir()).catch(() => [] as string[])) {
    const path = join(tmpdir(), name)
    if (!name.startsWith(TEMPLATE_PREFIX) || name.startsWith(`${TEMPLATE_PREFIX}build-`) || path === keep)
      continue
    const age = now - (await stat(path).then(s => s.mtimeMs, () => now))
    if (age > TEMPLATE_STALE_MS)
      await rm(path, { recursive: true, force: true })
  }
}

/**
 * Run `fixture` in its own process against a freshly migrated SQLite file.
 *
 * The suite's own process never touches a real database, so anything that
 * needs the native migrations, routes and ORM runs here instead: a copy of the
 * migrated schema template, then the fixture, which must exit 0 and print a
 * JSON line starting with `{"oracle":"<oracle>"`. On failure the directory,
 * with the fixture's output, is kept for inspection.
 *
 * `env` adds variables to the fixture's process, for a fixture that needs
 * config the suite's own environment does not give (the bunfig preloader reads
 * config before the fixture's first line runs, so setting it there is too
 * late). It never changes the schema, which comes from the migrations alone.
 */
export async function runPrivateDatabaseFixture(label: string, fixture: string, oracle: string, extraEnv: Record<string, string> = {}): Promise<string> {
  const schema = await migratedTemplate()
  const directory = await mkdtemp(join(tmpdir(), `open-farming-${oracle}-`))
  const database = join(directory, 'fixture.sqlite')
  let complete = false
  try {
    await copyFile(schema, database)
    const result = await runStep(label, directory, 'fixture', [fixture], testEnv(database, extraEnv))
    const oracleLine = result.stdout.split('\n').find(line => line.startsWith(`{"oracle":"${oracle}"`)) ?? ''
    expect(oracleLine, `${label} printed its oracle line`).not.toBe('')
    complete = true
    return oracleLine
  }
  finally {
    if (complete) await rm(directory, { recursive: true })
    else console.error(`${oracle.toUpperCase()}_FIXTURE_RETAINED`, directory)
  }
}
