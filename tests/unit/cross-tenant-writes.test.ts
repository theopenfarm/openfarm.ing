import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('no dashboard or herding write reaches another farmer\'s holding', async () => {
  await runPrivateDatabaseFixture('Cross-tenant writes', 'tests/fixtures/cross-tenant-writes.ts', 'cross-tenant-writes')
}, 240_000)
