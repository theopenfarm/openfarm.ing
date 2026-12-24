import type { BoundedProcessResult } from '@stacksjs/cli/process'
import { expect } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { runBoundedProcess } from '@stacksjs/cli/process'

export const PROJECT_ROOT = resolve(import.meta.dir, '../..')
/** The installed buddy CLI, run directly so a test gets what an operator gets. */
export const BUDDY = 'node_modules/@stacksjs/buddy/dist/cli.js'

/** Encrypts what a fixture stores. Its own, so a test means the same with a developer's .env and in CI, which has none. */
const FIXTURE_APP_KEY = `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`

/**
 * The environment of a process that works on its own SQLite file in test mode.
 *
 * The operational store shares that file, as it does in production. Left to
 * itself in test mode it is in memory, where it can never meet the database's
 * write lock: that is how a store write inside a transaction, which failed on
 * every production request, passed the whole suite.
 */
export function testDatabaseEnv(database: string, extra: Record<string, string> = {}): Record<string, string | undefined> {
  return { ...process.env, APP_KEY: FIXTURE_APP_KEY, OPENFARM_OPS_DB_PATH: database, ...extra, APP_ENV: 'test', NODE_ENV: 'test', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: database }
}

export interface ProjectProcessOptions {
  env: Record<string, string | undefined>
  /** Where to keep the process's stdout and stderr, as `<logName>.stdout` and `.stderr`. */
  logDirectory?: string
  logName?: string
  /** The exit code the test requires; `null` leaves it to the caller. Default 0. */
  expectExit?: number | null
  timeoutMs?: number
}

/**
 * Run `bun <args>` from the project root as its own bounded process group:
 * killed whole, children included, if it outlives `timeoutMs`, with its output
 * capped. Every test that starts the app, a fixture or buddy goes through here,
 * so none leaves an orphan behind or waits on one forever.
 */
export async function runProjectProcess(label: string, args: readonly string[], options: ProjectProcessOptions): Promise<BoundedProcessResult> {
  const result = await runBoundedProcess([process.execPath, '--no-install', '--no-env-file', ...args], {
    cwd: PROJECT_ROOT,
    env: options.env,
    timeoutMs: options.timeoutMs ?? 60_000,
    stdoutBytes: 1_048_576,
    stderrBytes: 262_144,
    strictUtf8: true,
    label,
  })
  if (options.logDirectory) {
    const name = options.logName ?? label
    await writeFile(join(options.logDirectory, `${name}.stdout`), result.stdout, { mode: 0o600, flag: 'wx' })
    await writeFile(join(options.logDirectory, `${name}.stderr`), result.stderr, { mode: 0o600, flag: 'wx' })
  }
  if (options.expectExit !== null)
    expect(result.exitCode, `${label}:\n${result.stdout}\n${result.stderr}`).toBe(options.expectExit ?? 0)
  return result
}
