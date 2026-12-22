import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a head count that comes up short alerts the holding and stays on record', async () => {
  await runPrivateDatabaseFixture('Herd counts', 'tests/fixtures/herd-counts.ts', 'herd-counts')
}, 280_000)
