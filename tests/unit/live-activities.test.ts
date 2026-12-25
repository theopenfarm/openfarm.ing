import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('Live Activities (Craft APNs + Web Dock), snooze, delivery ledger, and finding auto-read work end-to-end', async () => {
  await runPrivateDatabaseFixture('Live Activities and notification upgrades', 'tests/fixtures/live-activities.ts', 'live-activities')
}, 120_000)
