import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the nightly security jobs read every live holding in one pass and match the console', async () => {
  await runPrivateDatabaseFixture('Security postures', 'tests/fixtures/security-postures.ts', 'security-postures')
}, 240_000)
