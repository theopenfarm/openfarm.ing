import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a store write joins the transaction it is made in, commits or rolls back with it, and never waits for its lock', async () => {
  await runPrivateDatabaseFixture('Store transactions', 'tests/fixtures/store-transactions.ts', 'store-transactions')
}, 60_000)
