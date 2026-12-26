import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the incident API keeps a silent coercion alarm to itself and answers as the generated one did', async () => {
  await runPrivateDatabaseFixture('Incident API', 'tests/fixtures/incident-api.ts', 'incident-api')
}, 240_000)
