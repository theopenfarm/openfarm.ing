import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a drive\'s forecast is read while other writers can work, and judged only for the block it was read for', async () => {
  // Every query counts as slow, so the query log explains each one. An EXPLAIN
  // left open once stuck the connection on old rows and refused its writes, but
  // only when a query happened to be slow: this failed at random in CI.
  await runPrivateDatabaseFixture('Drive weather lock', 'tests/fixtures/drive-weather-lock.ts', 'drive-weather-lock', { DB_QUERY_LOGGING_SLOW_THRESHOLD: '0.0001' })
}, 240_000)
