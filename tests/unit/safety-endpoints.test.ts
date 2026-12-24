import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a launch, a spray map and an inspection bundle are only cleared when everything is there and nothing was changed', async () => {
  await runPrivateDatabaseFixture('Safety endpoints', 'tests/fixtures/safety-endpoints.ts', 'safety-endpoints')
}, 240_000)
