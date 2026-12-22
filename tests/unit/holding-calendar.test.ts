import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the holding calendar lists herd moves in the reader\'s language, and a private link reads it with its maker\'s access', async () => {
  await runPrivateDatabaseFixture('Holding calendar', 'tests/fixtures/holding-calendar.ts', 'holding-calendar')
}, 240_000)
