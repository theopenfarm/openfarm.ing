import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a corrected head count never blocks the recount after a broken-off drive', async () => {
  await runPrivateDatabaseFixture('Herd recount', 'tests/fixtures/herd-recount.ts', 'herd-recount')
}, 240_000)
