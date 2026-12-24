import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('pictures are stored as bytes within a limit, and the nightly jobs neither lose an alert nor report work they could not do', async () => {
  await runPrivateDatabaseFixture('Nightly upkeep', 'tests/fixtures/nightly-upkeep.ts', 'nightly-upkeep', { QUEUE_DRIVER: 'database' })
}, 240_000)
