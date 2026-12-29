import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a farm page leads to the farms nearby, and the directory finds what is in season', async () => {
  await runPrivateDatabaseFixture('Farm discovery', 'tests/fixtures/farm-discovery.ts', 'farm-discovery', { QUEUE_DRIVER: 'sync' })
}, 240_000)
