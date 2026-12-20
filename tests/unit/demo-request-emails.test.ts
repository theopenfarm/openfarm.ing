import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('legacy mixed-case visit bookings reach the account page after migration 187', async () => {
  await runPrivateDatabaseFixture('Demo request emails', 'tests/fixtures/demo-request-emails.ts', 'demo-request-emails')
}, 150_000)
