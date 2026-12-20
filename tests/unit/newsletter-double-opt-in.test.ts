import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a waitlist signup is confirmed by its owner before anything else is sent, and can always be undone', async () => {
  await runPrivateDatabaseFixture('Newsletter double opt-in', 'tests/fixtures/newsletter-double-opt-in.ts', 'newsletter-double-opt-in')
}, 280_000)
