import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('permits, response logs, legal holds and purges keep what they should and nothing else', async () => {
  await runPrivateDatabaseFixture('Security records', 'tests/fixtures/security-records.ts', 'security-records')
}, 240_000)
