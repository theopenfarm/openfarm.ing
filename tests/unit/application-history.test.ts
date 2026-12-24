import { test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProjectProcess, testDatabaseEnv } from '../support/processes'

test('approved revisions, application evidence, capability indexes and complete journal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'open-farming-applications-'))
  try {
    // The fixture builds its own minimal schema; the operational store makes its table in the same file.
    await runProjectProcess('Application history', ['tests/fixtures/applications.ts'], { env: testDatabaseEnv(join(dir, 'db')) })
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)
