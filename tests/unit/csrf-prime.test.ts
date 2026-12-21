import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the catalog stays cacheable and GET /api/csrf hands out the cookie unsafe requests need', async () => {
  await runPrivateDatabaseFixture('CSRF prime', 'tests/fixtures/csrf-prime.ts', 'csrf-prime')
}, 240_000)
