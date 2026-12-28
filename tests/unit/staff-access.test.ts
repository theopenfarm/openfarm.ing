import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('an administrator invites another by email, who proves the address and two factors before accepting, and access can be taken back', async () => {
  await runPrivateDatabaseFixture('Staff access', 'tests/fixtures/staff-access.ts', 'staff-access', { QUEUE_DRIVER: 'sync' })
}, 240_000)
