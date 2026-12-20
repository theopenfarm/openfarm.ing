import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the mailer honours unsubscribes and bounces recorded in email_suppressions', async () => {
  await runPrivateDatabaseFixture('Mail suppression', 'tests/fixtures/mail-suppression.ts', 'mail-suppression')
}, 150_000)
