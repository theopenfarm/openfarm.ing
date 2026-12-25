import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('multi-channel notifications deliver across in-app inbox, email, browser Web Push, SSE stream, and preferences', async () => {
  await runPrivateDatabaseFixture('Notifications and push', 'tests/fixtures/notifications-and-push.ts', 'notifications-and-push')
}, 120_000)
