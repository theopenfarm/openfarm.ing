import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('security:verify-chain passes intact incident chains and fails on every kind of tampering', async () => {
  await runPrivateDatabaseFixture('Security chain', 'tests/fixtures/security-chain.ts', 'security-chain')
}, 240_000)
