import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the console states no figure it does not have, and keeps every record in view', async () => {
  await runPrivateDatabaseFixture('Console figures', 'tests/fixtures/console-figures.ts', 'console-figures')
}, 280_000)
