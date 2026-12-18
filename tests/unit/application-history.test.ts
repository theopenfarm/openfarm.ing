import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'

test('approved revisions, application evidence, capability indexes and complete journal', () => {
  const dir = mkdtempSync('/tmp/openfarm-audit.')
  try {
    const run = Bun.spawnSync([process.execPath, '--no-env-file', 'tests/fixtures/applications.ts'], {
      env: { ...process.env, NODE_ENV: 'test', APP_ENV: 'test', OPENFARM_OPS_DB_PATH: ':memory:', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: dir + '/db' },
    })
    expect(run.exitCode, run.stderr.toString()).toBe(0)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
