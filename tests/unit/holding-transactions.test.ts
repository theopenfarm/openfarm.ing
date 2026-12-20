import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a new holding and a parcel import are written whole or not at all', async () => {
  await runPrivateDatabaseFixture('Holding transactions', 'tests/fixtures/holding-transactions.ts', 'holding-transactions')
}, 240_000)
