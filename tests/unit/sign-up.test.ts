import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('sign-up and forgot-password answer known and unknown addresses alike', async () => {
  await runPrivateDatabaseFixture('Sign-up', 'tests/fixtures/sign-up.ts', 'sign-up', {
    APP_KEY: `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`,
    QUEUE_DRIVER: 'database',
  })
}, 240_000)
