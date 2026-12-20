import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('incident chains, legal hold, retention purge, emergency halt and move expiry write as one unit each', async () => {
  await runPrivateDatabaseFixture('Security transactions', 'tests/fixtures/security-transactions.ts', 'security-transactions')
}, 240_000)
