import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('password accounts confirm their email through the mailed single-use link', async () => {
  await runPrivateDatabaseFixture('Email verification', 'tests/fixtures/email-verification.ts', 'email-verification')
}, 150_000)
