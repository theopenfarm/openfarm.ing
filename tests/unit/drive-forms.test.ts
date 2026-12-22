import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a drive is started, finished and counted back in from the website', async () => {
  await runPrivateDatabaseFixture('Drive forms', 'tests/fixtures/drive-forms.ts', 'drive-forms')
}, 150_000)
