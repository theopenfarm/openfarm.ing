import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the dashboard counts findings and last flights in SQL, per holding', async () => {
  await runPrivateDatabaseFixture('Dashboard aggregates', 'tests/fixtures/dashboard-aggregates.ts', 'dashboard-aggregates')
}, 240_000)
