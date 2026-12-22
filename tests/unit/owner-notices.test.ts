import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the owner is told once per stage what runs out, and once per night about frost', async () => {
  await runPrivateDatabaseFixture('Owner notices', 'tests/fixtures/owner-notices.ts', 'owner-notices')
}, 240_000)
