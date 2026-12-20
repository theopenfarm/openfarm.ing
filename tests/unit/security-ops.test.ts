import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('security:ops never seeds a production holding and runs its checks', async () => {
  await runPrivateDatabaseFixture('Security ops', 'tests/fixtures/security-ops.ts', 'security-ops')
}, 240_000)
