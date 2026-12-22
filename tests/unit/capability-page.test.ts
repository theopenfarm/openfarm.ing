import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a capability page says its headline and summary once, with figures in the page language', async () => {
  await runPrivateDatabaseFixture('Capability page', 'tests/fixtures/capability-page.ts', 'capability-page')
}, 280_000)
