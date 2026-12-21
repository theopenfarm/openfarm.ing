import { test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProjectProcess, testDatabaseEnv } from '../support/processes'

test('dispatch guards, count reconciliation, mission transitions and concurrent route reservation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'open-farming-drive-'))
  try {
    // The operational store shares the fixture's database file, as in production.
    const database = join(dir, 'db')
    await runProjectProcess('Drive operations', ['tests/fixtures/drive.ts'], { env: testDatabaseEnv(database, { OPENFARM_OPS_DB_PATH: database }) })
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)
