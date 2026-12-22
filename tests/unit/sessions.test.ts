import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('browser and API sessions: how long they last, the refresh exchange, and what ends them', async () => {
  await runPrivateDatabaseFixture('Sessions', 'tests/fixtures/sessions.ts', 'sessions', {
    APP_KEY: `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`,
  })
}, 240_000)
