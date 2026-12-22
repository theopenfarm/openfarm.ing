import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a mob can be planned, authorised and driven out of a fire, and never into one', async () => {
  await runPrivateDatabaseFixture('Emergency moves', 'tests/fixtures/emergency-moves.ts', 'emergency-moves')
}, 240_000)
