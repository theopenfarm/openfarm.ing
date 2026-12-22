import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the confirmation asked before a protected security action, and how to give it', async () => {
  await runPrivateDatabaseFixture('Step-up', 'tests/fixtures/step-up.ts', 'step-up', {
    APP_KEY: `base64:${Buffer.from('fixture-app-key-not-production!!').toString('base64')}`,
  })
}, 240_000)
