import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('sentences with a value inside are translated whole, in every language', async () => {
  await runPrivateDatabaseFixture('Sentence placeholders', 'tests/fixtures/sentence-placeholders.ts', 'sentence-placeholders')
}, 240_000)
