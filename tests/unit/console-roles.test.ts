import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('each team role sees what it may read, is offered what it may change, and is never told "all clear" unread', async () => {
  await runPrivateDatabaseFixture('Console roles', 'tests/fixtures/console-roles.ts', 'console-roles')
}, 280_000)
