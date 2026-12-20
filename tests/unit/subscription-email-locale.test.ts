import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the waitlist confirmation request and welcome are written in the language the visitor signed up in', async () => {
  await runPrivateDatabaseFixture('Subscription email locale', 'tests/fixtures/subscription-email-locale.ts', 'subscription-email-locale')
}, 240_000)
