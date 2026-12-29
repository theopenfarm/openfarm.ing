import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('administrators start on their own page, answer visit requests, look after farm pages and help people sign in', async () => {
  await runPrivateDatabaseFixture('Staff desk', 'tests/fixtures/staff-desk.ts', 'staff-desk', { QUEUE_DRIVER: 'sync' })
}, 240_000)
