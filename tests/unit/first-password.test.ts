import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('an account with a password somebody else chose does nothing until its holder has their own', async () => {
  await runPrivateDatabaseFixture('First password', 'tests/fixtures/first-password.ts', 'first-password')
}, 240_000)
