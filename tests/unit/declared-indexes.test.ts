import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('every index on an app table is declared by its model, so table rebuilds keep it', async () => {
  await runPrivateDatabaseFixture('Declared indexes', 'tests/fixtures/declared-indexes.ts', 'declared-indexes')
}, 150_000)
