import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('fawn rescue links: shared by the holding, read and confirmed by token, ended by the holding', async () => {
  await runPrivateDatabaseFixture('Rescue links', 'tests/fixtures/rescue-links.ts', 'rescue-links')
}, 240_000)
