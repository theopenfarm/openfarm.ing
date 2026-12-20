import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('every console page renders signed in, in every language, with each string filled', async () => {
  await runPrivateDatabaseFixture('Dashboard pages render', 'tests/fixtures/dashboard-pages-render.ts', 'dashboard-pages-render')
}, 280_000)
