import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('two-factor sign-in: re-authentication, a stable QR, recovery codes and the sign-in challenge', async () => {
  await runPrivateDatabaseFixture('Two-factor sign-in', 'tests/fixtures/two-factor.ts', 'two-factor')
}, 240_000)
