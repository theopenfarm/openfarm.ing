import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('starter sensors wait for their first heartbeat, and the watchdog flags only sensors that went quiet', async () => {
  await runPrivateDatabaseFixture('Sensor heartbeats', 'tests/fixtures/sensor-heartbeats.ts', 'sensor-heartbeats', {
    SECURITY_EDGE_WEBHOOK_SECRET: 'fixture-edge-secret-not-for-production-0123456789',
  })
}, 240_000)
