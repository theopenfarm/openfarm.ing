import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a stopped scheduler, job or queue worker fails the monitor probe and never the deploy probe', async () => {
  await runPrivateDatabaseFixture('Background health', 'tests/fixtures/background-health.ts', 'background-health', { QUEUE_DRIVER: 'database' })
}, 240_000)
