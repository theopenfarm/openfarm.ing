import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a farmer changes their name, address, password and mail choices, each only with what it takes', async () => {
  await runPrivateDatabaseFixture('Account details', 'tests/fixtures/account-details.ts', 'account-details', {
    MAIL_MAILER: 'capture',
  })
}, 280_000)
