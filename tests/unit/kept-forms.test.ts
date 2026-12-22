import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a refused form keeps what was typed, and signing in leads to the page that was asked for', async () => {
  await runPrivateDatabaseFixture('Kept forms', 'tests/fixtures/kept-forms.ts', 'kept-forms')
}, 280_000)
