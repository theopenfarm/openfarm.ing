import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('farm profile, API keys, erasure preview, other sessions and the disarm keypad over HTTP', async () => {
  await runPrivateDatabaseFixture('Account endpoints', 'tests/fixtures/account-endpoints.ts', 'account-endpoints')
}, 240_000)
