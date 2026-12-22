import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a refused form keeps what was typed, and signing in leads to the page that was asked for', async () => {
  await runPrivateDatabaseFixture('Kept forms', 'tests/fixtures/kept-forms.ts', 'kept-forms', {
    // A sign-up signs its confirmation link with this; CI has no .env to take one from.
    APP_KEY: `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`,
  })
}, 280_000)
