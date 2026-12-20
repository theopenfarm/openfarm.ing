import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runBoundedProcess } from '@stacksjs/cli/process'

test('password accounts confirm their email through the mailed single-use link', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'open-farming-verify-'))
  const database = join(directory, 'verify.sqlite')
  const env = { ...process.env, APP_ENV: 'test', NODE_ENV: 'test', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: database }
  const cwd = resolve(import.meta.dir, '../..')
  let complete = false
  try {
    for (const [name, args] of [
      ['migrate', ['node_modules/@stacksjs/buddy/dist/cli.js', 'migrate']],
      ['verify', ['tests/fixtures/email-verification.ts']],
    ] as const) {
      const result = await runBoundedProcess([process.execPath, '--no-install', '--no-env-file', ...args], {
        cwd, env, timeoutMs: 60_000, stdoutBytes: 1_048_576, stderrBytes: 262_144, strictUtf8: true, label: `Email verification ${name}`,
      })
      await writeFile(join(directory, `${name}.stdout`), result.stdout, { mode: 0o600, flag: 'wx' })
      await writeFile(join(directory, `${name}.stderr`), result.stderr, { mode: 0o600, flag: 'wx' })
      expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0)
      if (name === 'verify')
        expect(result.stdout.split('\n').some(line => line.startsWith('{"oracle":"email-verification"'))).toBe(true)
    }
    complete = true
  }
  finally {
    if (complete) await rm(directory, { recursive: true })
    else console.error('EMAIL_VERIFICATION_FIXTURE_RETAINED', directory)
  }
}, 150_000)
