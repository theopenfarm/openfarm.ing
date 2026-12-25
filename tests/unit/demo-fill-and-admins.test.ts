import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('seeds rich demonstration holdings, passes chain and compliance audits, and gives every configured admin a full dashboard', async () => {
  await runPrivateDatabaseFixture('Demo fill and admin dashboard', 'tests/fixtures/demo-fill-and-admins.ts', 'demo-fill-and-admins')
}, 120_000)
