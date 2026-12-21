import { test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProjectProcess, testDatabaseEnv } from '../support/processes'

test('approved revisions, application evidence, capability indexes and complete journal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'open-farming-applications-'))
  try {
    // The fixture builds its own minimal schema, and keeps the operational store in memory.
    await runProjectProcess('Application history', ['tests/fixtures/applications.ts'], { env: testDatabaseEnv(join(dir, 'db'), { OPENFARM_OPS_DB_PATH: ':memory:' }) })
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)
