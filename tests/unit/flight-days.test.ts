import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a preferred day is checked, kept beside the schedule, and shown on every page, calendar and app', async () => {
  await runPrivateDatabaseFixture('Flight days', 'tests/fixtures/flight-days.ts', 'flight-days')
}, 280_000)
