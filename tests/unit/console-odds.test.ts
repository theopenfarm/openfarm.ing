import { it } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

it('a device can be revoked, a season changed, and every table reached from the console', async () => {
  await runPrivateDatabaseFixture('Console odds', 'tests/fixtures/console-odds.ts', 'console-odds')
}, 60_000)
