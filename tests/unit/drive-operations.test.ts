import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'

test('dispatch guards, count reconciliation, mission transitions and concurrent route reservation', () => {
  const dir = mkdtempSync('/tmp/openfarm-audit.')
  try {
    const run = Bun.spawnSync([process.execPath, '--no-env-file', 'tests/fixtures/drive.ts'], {
      env: { ...process.env, NODE_ENV: 'test', APP_ENV: 'test', OPENFARM_OPS_DB_PATH: dir + '/db', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: dir + '/db' },
    })
    expect(run.exitCode, run.stderr.toString()).toBe(0)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
