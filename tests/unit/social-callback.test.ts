import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the Google callback checks state, PKCE, audience and verification, and never takes over an unverified account', async () => {
  await runPrivateDatabaseFixture('Social callback', 'tests/fixtures/social-callback.ts', 'social-callback', {
    GOOGLE_CLIENT_ID: 'open-farming-test-client',
    GOOGLE_CLIENT_SECRET: 'open-farming-test-secret',
  })
}, 240_000)
