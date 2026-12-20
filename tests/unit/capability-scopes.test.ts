import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('field overrides keep the on-site approval of their holding', async () => {
  await runPrivateDatabaseFixture('Capability scopes', 'tests/fixtures/capability-scopes.ts', 'capability-scopes')
}, 150_000)
