import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a signed unsubscribe link asks first, then takes the address off the list', async () => {
  await runPrivateDatabaseFixture('Newsletter unsubscribe', 'tests/fixtures/newsletter-unsubscribe.ts', 'newsletter-unsubscribe')
}, 240_000)
