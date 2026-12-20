import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the ops reports run through buddy, and the readiness gate refuses production without its keys', async () => {
  await runPrivateDatabaseFixture('Ops commands', 'tests/fixtures/ops-commands.ts', 'ops-commands')
}, 240_000)
