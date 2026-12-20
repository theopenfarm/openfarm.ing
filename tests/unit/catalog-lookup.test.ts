import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('capability and use-case detail pages read the cached catalog, not a query per request', async () => {
  await runPrivateDatabaseFixture('Catalog lookup', 'tests/fixtures/catalog-lookup.ts', 'catalog-lookup')
}, 240_000)
