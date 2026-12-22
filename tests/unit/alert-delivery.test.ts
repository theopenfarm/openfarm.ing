import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('an alert that needs a person reaches the owner, then the deputy and the control room, once each', async () => {
  await runPrivateDatabaseFixture('Alert delivery', 'tests/fixtures/alert-delivery.ts', 'alert-delivery')
}, 240_000)
