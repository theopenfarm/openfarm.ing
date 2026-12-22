import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('an operator closes a flight with its findings, only on the holding that issued the key', async () => {
  await runPrivateDatabaseFixture('Operator flights', 'tests/fixtures/operator-flights.ts', 'operator-flights')
}, 240_000)
