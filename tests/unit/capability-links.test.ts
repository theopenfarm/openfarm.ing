import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('first-responder passes and rescue links show only what was recorded and end when revoked', async () => {
  await runPrivateDatabaseFixture('Capability links', 'tests/fixtures/capability-links.ts', 'capability-links')
}, 240_000)
