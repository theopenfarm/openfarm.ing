import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a drive\'s forecast is read while other writers can work, and judged only for the block it was read for', async () => {
  await runPrivateDatabaseFixture('Drive weather lock', 'tests/fixtures/drive-weather-lock.ts', 'drive-weather-lock')
}, 240_000)
