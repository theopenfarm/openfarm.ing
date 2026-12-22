import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('each team role reaches what it was granted, field grants stay on their fields, and a badly named holding is refused', async () => {
  await runPrivateDatabaseFixture('Team roles', 'tests/fixtures/team-roles.ts', 'team-roles', { QUEUE_DRIVER: 'database' })
}, 240_000)
