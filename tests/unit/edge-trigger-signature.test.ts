import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a signed edge trigger lands only on the holding whose key signed it', async () => {
  await runPrivateDatabaseFixture('Edge trigger signature', 'tests/fixtures/edge-trigger-signature.ts', 'edge-trigger-signature', {
    SECURITY_EDGE_WEBHOOK_SECRET: 'fixture-edge-secret-not-for-production-0123456789',
    // The old opt-in for signing with the deployment secret must have no effect.
    SECURITY_EDGE_ALLOW_LEGACY_SHARED_SECRET: '1',
  })
}, 240_000)
