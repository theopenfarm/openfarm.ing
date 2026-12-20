import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('catalog:sync publishes atomically, and --dry-run rolls everything back', async () => {
  await runPrivateDatabaseFixture('Catalog sync', 'tests/fixtures/catalog-sync.ts', 'catalog-sync')
}, 240_000)
