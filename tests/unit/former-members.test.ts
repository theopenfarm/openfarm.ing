import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('what a person set up on a holding stops when their access ends, and ended access is forgotten after a year', async () => {
  await runPrivateDatabaseFixture('Former members', 'tests/fixtures/former-members.ts', 'former-members')
}, 240_000)
