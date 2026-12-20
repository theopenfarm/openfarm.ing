import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a farmer can reset a forgotten password through the site\'s own pages', async () => {
  await runPrivateDatabaseFixture('Password reset', 'tests/fixtures/password-reset.ts', 'password-reset')
}, 240_000)
