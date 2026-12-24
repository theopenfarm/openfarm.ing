import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('browser and API sessions: how long they last, the refresh exchange, and what ends them', async () => {
  await runPrivateDatabaseFixture('Sessions', 'tests/fixtures/sessions.ts', 'sessions')
}, 240_000)
