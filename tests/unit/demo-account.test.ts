import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('demo:account --dry-run reports the holdings it would move and moves none', async () => {
  await runPrivateDatabaseFixture('Demo account', 'tests/fixtures/demo-account.ts', 'demo-account')
}, 240_000)
