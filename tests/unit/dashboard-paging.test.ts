import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('dashboard lists page through every row, counts cover every row, and exports are complete', async () => {
  await runPrivateDatabaseFixture('Dashboard paging', 'tests/fixtures/dashboard-paging.ts', 'dashboard-paging')
}, 240_000)
