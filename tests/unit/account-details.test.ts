import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a farmer changes their name, address, password and mail choices, each only with what it takes', async () => {
  await runPrivateDatabaseFixture('Account details', 'tests/fixtures/account-details.ts', 'account-details', {
    MAIL_MAILER: 'capture',
    // Signs the confirmation link. CI has no .env, so the fixture gets a key of its own (32 bytes, base64).
    APP_KEY: `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`,
  })
}, 280_000)
