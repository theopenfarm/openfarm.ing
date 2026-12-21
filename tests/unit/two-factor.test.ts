import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('two-factor sign-in: re-authentication, a stable QR, recovery codes and the sign-in challenge', async () => {
  // The pending secret is encrypted with APP_KEY. CI runs without .env, so
  // the fixture gets a test key of its own (32 bytes, base64).
  await runPrivateDatabaseFixture('Two-factor sign-in', 'tests/fixtures/two-factor.ts', 'two-factor', {
    APP_KEY: `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`,
  })
}, 240_000)
