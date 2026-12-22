import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('an API key gets exactly the ticked rights, and is announced before it stops working', async () => {
  await runPrivateDatabaseFixture('API key form', 'tests/fixtures/api-key-form.ts', 'api-key-form')
}, 280_000)
