import { expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runBoundedProcess } from '@stacksjs/cli/process'

/**
 * Run `fixture` in its own process against a freshly migrated SQLite file.
 *
 * The suite's own process never touches a real database, so anything that
 * needs the native migrations, routes and ORM runs here instead: `migrate`
 * first, then the fixture, which must exit 0 and print a JSON line starting
 * with `{"oracle":"<oracle>"`. On failure the directory, with both processes'
 * output, is kept for inspection.
 *
 * `env` adds variables to both processes, for a fixture that needs config the
 * suite's own environment does not give (the bunfig preloader reads config
 * before the fixture's first line runs, so setting it there is too late).
 */
export async function runPrivateDatabaseFixture(label: string, fixture: string, oracle: string, extraEnv: Record<string, string> = {}): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), `open-farming-${oracle}-`))
  const database = join(directory, 'fixture.sqlite')
  const env = { ...process.env, ...extraEnv, APP_ENV: 'test', NODE_ENV: 'test', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: database }
  const cwd = resolve(import.meta.dir, '../..')
  let complete = false
  let oracleLine = ''
  try {
    for (const [name, args] of [
      ['migrate', ['node_modules/@stacksjs/buddy/dist/cli.js', 'migrate']],
      ['fixture', [fixture]],
    ] as const) {
      const result = await runBoundedProcess([process.execPath, '--no-install', '--no-env-file', ...args], {
        cwd, env, timeoutMs: 60_000, stdoutBytes: 1_048_576, stderrBytes: 262_144, strictUtf8: true, label: `${label} ${name}`,
      })
      await writeFile(join(directory, `${name}.stdout`), result.stdout, { mode: 0o600, flag: 'wx' })
      await writeFile(join(directory, `${name}.stderr`), result.stderr, { mode: 0o600, flag: 'wx' })
      expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
      if (name === 'fixture') {
        oracleLine = result.stdout.split('\n').find(line => line.startsWith(`{"oracle":"${oracle}"`)) ?? ''
        expect(oracleLine, `${label} printed its oracle line`).not.toBe('')
      }
    }
    complete = true
    return oracleLine
  }
  finally {
    if (complete) await rm(directory, { recursive: true })
    else console.error(`${oracle.toUpperCase()}_FIXTURE_RETAINED`, directory)
  }
}
