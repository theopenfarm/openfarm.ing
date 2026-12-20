import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the daily schedule books due, in-season flights on the day it is given', async () => {
  await runPrivateDatabaseFixture('Capability flights', 'tests/fixtures/capability-flights.ts', 'capability-flights')
}, 240_000)
