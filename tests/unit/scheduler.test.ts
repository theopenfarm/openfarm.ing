import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the scheduler backs up nightly and restores that dump every day', async () => {
  await runPrivateDatabaseFixture('Scheduler', 'tests/fixtures/scheduler.ts', 'scheduler')
}, 120_000)
