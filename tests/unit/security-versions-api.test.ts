import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the zone and permit lists mark the version in force', async () => {
  await runPrivateDatabaseFixture('Security versions API', 'tests/fixtures/security-versions-api.ts', 'security-versions-api')
}, 240_000)
