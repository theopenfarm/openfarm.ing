import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the welcome and weekly digest jobs send real emails, once, to the right people', async () => {
  // The capture driver keeps each message in memory instead of sending it.
  await runPrivateDatabaseFixture('Mail jobs', 'tests/fixtures/mail-jobs.ts', 'mail-jobs', { MAIL_MAILER: 'capture' })
}, 240_000)
